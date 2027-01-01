const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { local, validate, useDesktop } = require("../app/commands");
const { matching } = require("../app/window-control");
// These tests only read phrases and lists. They never run a system command.
const {
  systemCommand,
  validSystem,
  confirmed,
} = require("../app/system-control");
const installed = require("../app/installed-apps");
const tools = require("../app/tools");
const { candidateScore, Lyrics } = require("../app/lyrics");
const { wavToPcm, VoiceStudioTTS } = require("../app/voicestudio");
const { MemoryStore } = require("../app/memory");
const win = (text) => local(text, "auto", "win32");

test("system phrases map to fixed commands, and other words never do", () => {
  for (const [said, command] of [
    ["volume badha do", "volume_up"],
    ["set volume to 30%", "volume 30"],
    ["brightness 40 karo", "brightness 40"],
    ["PC band kar do", "shutdown"],
    ["wifi settings kholo", "wifi_settings"],
  ])
    assert.deepEqual(win(said), { action: "system", text: command });
  for (const said of ["volume 300", "don't shut down", "restart the server"])
    assert.equal(systemCommand(said), undefined);
  assert.equal(validSystem("shutdown & calc"), false);
  assert.throws(
    () => validate([{ action: "system", text: "format c:" }]),
    /Unsupported system command/,
  );
});
test("commands that can lose work are on the list that always asks", () => {
  assert.deepEqual(Object.keys(confirmed).sort(), [
    "close_all_windows",
    "empty_recycle_bin",
    "restart",
    "shutdown",
    "sign_out",
  ]);
});
test("a window is found by its app first, then by its title", () => {
  const list = [
    { app: "chrome", title: "WhatsApp - Google Chrome" },
    { app: "Code", title: "main.js - jiwa - Visual Studio Code" },
    { app: "WhatsApp", title: "WhatsApp" },
    { app: "ApplicationFrameHost", title: "Settings" },
  ];
  const titles = (name) => matching(list, name).map((w) => w.title);
  assert.deepEqual(titles("whatsapp"), ["WhatsApp"]);
  assert.deepEqual(titles("settings"), ["Settings"]);
  assert.deepEqual(titles("visual studio code"), [list[1].title]);
  assert.deepEqual(titles("jiwa"), [list[1].title]);
  assert.deepEqual(titles("app"), []);
  assert.deepEqual(titles("a"), []);
});
test("close and open accept only what this computer has", (t) => {
  t.after(() => useDesktop({ app: () => false, window: () => false }));
  useDesktop({
    app: (name) => name === "obs studio",
    window: (name) => name === "whatsapp",
  });
  assert.deepEqual(win("whatsapp ko band karo"), {
    action: "close_window",
    text: "whatsapp",
  });
  assert.deepEqual(win("minimise whatsapp"), {
    action: "minimize_window",
    text: "whatsapp",
  });
  assert.equal(win("close the popup"), undefined);
  assert.deepEqual(win("obs studio kholo"), {
    action: "open",
    text: "obs studio",
  });
  assert.equal(win("darwaza kholo"), undefined);
  assert.throws(
    () => validate([{ action: "close_window", text: "photoshop" }]),
    /Unsupported window target/,
  );
  assert.throws(
    () => validate([{ action: "open", text: "photoshop" }]),
    /Unsupported app/,
  );
});
test("a page opens only from a plain web address", () => {
  const [step] = validate([{ action: "open_url", text: "https://github.com" }]);
  assert.equal(step.text, "https://github.com/");
  for (const text of [
    "file:///c:/windows",
    "javascript:alert(1)",
    "https://a:b@example.com",
    "github",
  ])
    assert.throws(() => validate([{ action: "open_url", text }]), /https/);
});
test("Start menu names match whole words and skip uninstallers", (t) => {
  t.after(() => installed.setApps([]));
  installed.setApps([
    { Name: "Word", AppID: "w" },
    { Name: "VLC media player", AppID: "v" },
    { Name: "Uninstall VLC", AppID: "u" },
    { Name: "WordPad Classic", AppID: "p" },
  ]);
  assert.equal(installed.findInstalled("word").id, "w");
  assert.equal(installed.findInstalled("vlc").id, "v");
  assert.equal(installed.findInstalled("media player").id, "v");
  assert.equal(installed.findInstalled("uninstall vlc"), null);
  assert.equal(installed.findInstalled("pad"), null);
});
test("tool phrases open the right page and check the address", () => {
  assert.equal(
    tools.toolCommand("gmail kholo").url,
    "https://mail.google.com/",
  );
  assert.equal(tools.toolCommand("recent projects dikhao").page, "projects");
  assert.equal(tools.toolCommand("my repos").page, "github");
  const url = new URL(tools.toolCommand("email a@b.co about lunch").url);
  assert.equal(url.searchParams.get("to"), "a@b.co");
  assert.equal(url.searchParams.get("su"), "lunch");
  assert.equal(tools.toolCommand("open notepad"), undefined);
  assert.throws(() => tools.composeURL({ to: "not an address" }), /address/);
  assert.equal(tools.projectCommand("jiwa project kholo"), "jiwa");
  assert.equal(tools.browseURL("github.com/a"), "https://github.com/a");
  assert.match(tools.browseURL("cats and dogs"), /google\.com\/search\?q=cats/);
});
test("lyrics of another artist, or another recording, are refused", () => {
  const song = {
    trackName: "Lost in Love",
    artistName: "Air Supply",
    duration: 233,
    syncedLyrics: "[00:01.00] words",
  };
  const score = (artist, duration) =>
    candidateScore(song, "Lost in Love", artist, duration);
  assert.equal(score("Humnava", 200), -1);
  assert.equal(score("Humnava", 233), -1);
  assert.equal(score("Humnava", 0), -1);
  assert.equal(score("", 0), -1);
  assert.ok(score("Air Supply", 233) > 90);
  assert.ok(score("", 235) > 52);
});
test("times made for another version are not used as captions", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const item = {
    trackName: "Tum Hi Ho",
    artistName: "Arijit Singh",
    duration: 262,
    syncedLyrics: "[00:30.00] first\n[00:40.00] second",
  };
  t.mock.method(globalThis, "fetch", async (url) => ({
    ok: true,
    json: async () => (String(url).includes("/search") ? [item] : item),
  }));
  const lyrics = new Lyrics({ file: path.join(dir, "cache.json") });
  const find = (duration) =>
    lyrics.find({ title: "Tum Hi Ho", artist: "Arijit Singh", duration });
  assert.equal((await find(260))[0].t, 30);
  assert.deepEqual(
    (await find(420)).map((l) => [l.text, l.plain]),
    [
      ["first", true],
      ["second", true],
    ],
  );
});
test("VoiceStudio speaks only with the voice named Jarvis", async (t) => {
  let voices = [{ voice_id: "alloy", name: "alloy", type: "openai_alias" }];
  t.mock.method(globalThis, "fetch", async () => ({
    ok: true,
    json: async () => ({ voices }),
  }));
  const phases = [];
  const voice = new VoiceStudioTTS({ onChange: (p) => phases.push(p) });
  assert.equal(await voice.check(), "no-voice");
  await assert.rejects(voice.synthesize("hello"), /not ready/);
  voices = [...voices, { voice_id: "p1", name: "My Jarvis", type: "profile" }];
  assert.equal(await voice.check(), "ready");
  assert.equal(voice.voice, "p1");
  assert.deepEqual(phases, ["no-voice", "ready"]);
});
test("a WAV file becomes 24 kHz mono samples", () => {
  const frames = 480;
  const wav = Buffer.alloc(44 + frames * 4);
  wav.write("RIFF", 0);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(48000, 24);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(0xffffffff, 40);
  for (let i = 0; i < frames * 2; i++) wav.writeInt16LE(8192, 44 + i * 2);
  const pcm = wavToPcm(wav);
  assert.equal(pcm.length, 480);
  assert.ok(Math.abs(pcm.readInt16LE(100) - 8192) <= 1);
  assert.throws(() => wavToPcm(Buffer.from("ID3 not a wave file")), /WAV/);
});
test("history and memory survive a restart, and old files are imported", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-test-"));
  let store;
  t.after(() => {
    store?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.writeFileSync(
    path.join(dir, "jarvis-history.json"),
    JSON.stringify([{ role: "user", text: "old request", at: 5 }]),
  );
  store = new MemoryStore(dir);
  store.addMessage("assistant", "100% done");
  store.captureFromText("Hey Jarvis, remember that my exam is on Monday.");
  store.captureFromText("do you remember my exam");
  store.close();
  store = new MemoryStore(dir);
  assert.deepEqual(
    store.getHistory(9).map((m) => m.text),
    ["old request", "100% done"],
  );
  assert.equal(store.getHistory(9)[0].at, 5);
  assert.equal(store.getHistory(9, "0%").length, 1);
  assert.deepEqual(
    store.getMemories().map((m) => m.text),
    ["my exam is on Monday"],
  );
  assert.match(store.describeForPrompt(), /my exam is on Monday/);
});
test("switches say on or off, so saying one twice never undoes it", () => {
  for (const [said, command] of [
    ["mute", "mute"],
    ["unmute", "unmute"],
    ["wifi band karo", "wifi_off"],
    ["turn on bluetooth", "bluetooth_on"],
    ["mic off karo", "mic_mute"],
    ["dark mode", "dark_mode"],
    ["kitne baje hain", "time"],
  ])
    assert.equal(systemCommand(said), command);
  assert.equal(systemCommand("turn off the lights"), undefined);
});

{
  const { EventEmitter } = require("node:events");
  const { Gemini } = require("../app/gemini");
  const { takeover } = require("../app/input-guard");
  const { wavToPcm } = require("../app/voicestudio");
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  class Socket extends EventEmitter {
    readyState = 1;
    sent = [];
    send(json) {
      this.sent.push(JSON.parse(json));
    }
    close() {}
    say(event) {
      this.emit("message", Buffer.from(JSON.stringify(event)));
    }
  }
  const live = async (t, act) => {
    const actions = [],
      done = [],
      errors = [];
    const bot = new Gemini(
      "google-test",
      {
        provider: "gemini",
        model: "gemini-4-live",
        frame: async () => "data:image/jpeg;base64,Ymx1ZQ==",
        arm() {},
        cancel() {},
        status() {},
        done: (s) => done.push(s),
        error: (s) => errors.push(s),
        act: async (steps) => {
          actions.push(steps);
          return act ? act(steps) : "Volume 40%";
        },
      },
      Socket,
    );
    t.after(() => bot.close());
    const ready = bot.voiceReady();
    bot.ws.emit("open");
    bot.ws.say({ setupComplete: {} });
    await ready;
    bot.audio(Buffer.alloc(640));
    await pause(5);
    return { bot, ws: bot.ws, actions, done, errors };
  };
  const heard = (text) => ({
    serverContent: { inputTranscription: { text } },
  });
  const tool = (id, steps) => ({
    toolCall: { functionCalls: [{ id, name: "desktop", args: { steps } }] },
  });

  test("a plain spoken command runs without waiting for the AI, and only once", async (t) => {
    const { ws, actions, done, errors } = await live(t);
    ws.say(heard("volume"));
    ws.say(heard(" 40"));
    await pause(550);
    assert.equal(actions.length, 1);
    assert.equal(actions[0][0].action, "system");
    assert.deepEqual(done, ["Volume 40%"]);
    // The AI's own call for the same sentence arrives late.
    ws.say(tool("late", actions[0]));
    await pause(20);
    assert.equal(actions.length, 1);
    assert.match(JSON.stringify(ws.sent.at(-1)), /already done/);
    ws.say({ serverContent: { turnComplete: true } });
    await pause(1200);
    // The next request is a new one.
    ws.say(heard("volume 40"));
    await pause(550);
    assert.equal(actions.length, 2);
    assert.deepEqual(errors, []);
  });

  test("a sentence that goes on is left to the AI", async (t) => {
    const { ws, actions } = await live(t);
    ws.say(heard("open chrome"));
    await pause(150);
    ws.say(heard(" and look for flights to Pune"));
    await pause(600);
    assert.deepEqual(actions, []);
  });

  test("Gemini connects without sharp screens when a model refuses them", async (t) => {
    const bot = new Gemini(
      "google-test",
      { provider: "gemini", model: "gemini-4-live", error() {} },
      Socket,
    );
    t.after(() => bot.close());
    const ready = bot.voiceReady();
    const first = bot.ws;
    first.emit("open");
    const setting = (ws) => ws.sent[0].setup.generationConfig.mediaResolution;
    assert.equal(setting(first), "MEDIA_RESOLUTION_HIGH");
    first.emit("close", 1007);
    await pause(450);
    assert.notEqual(bot.ws, first);
    bot.ws.emit("open");
    assert.equal(setting(bot.ws), undefined);
    bot.ws.say({ setupComplete: {} });
    await ready;
  });

  test("a bump of the mouse is not a takeover, a real movement is", () => {
    let time = 0;
    const bump = takeover("controller", 0, () => time);
    assert.equal(bump({ x: 100, y: 100 }), false);
    time = 50;
    assert.equal(bump({ x: 130, y: 100 }), false);
    time = 900;
    assert.equal(bump({ x: 130, y: 100 }), false);
    time = 950;
    assert.equal(bump({ x: 400, y: 300 }), true);
  });

  test("a recorded sentence is converted to the rate the AI listens at", () => {
    const wav = Buffer.alloc(44 + 3200);
    wav.write("RIFF", 0);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16000, 24);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(3200, 40);
    assert.equal(wavToPcm(wav, 16000).length, 3200);
    assert.equal(wavToPcm(wav).length, 4800);
  });
}

test("the notch panel is not itself a tab, or it would swallow every click", () => {
  const source = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "../app/notch-ui.js"),
    "utf8",
  );
  assert(!/el\.dataset\.tab\s*=/.test(source));
  assert(!source.includes('closest("[data-tab]")'));
});
test("volume and brightness questions are answered on this PC", () => {
  const { local } = require("../app/commands");
  for (const text of ["volume kitna hai", "what is the volume"])
    assert.equal(local(text)?.text, "volume_status", text);
  assert.equal(local("brightness kitni hai")?.text, "brightness_status");
  assert.equal(local("volume 40")?.text, "volume 40");
});

test("on a slow upload the pictures wait, so the voice is never held up", async (t) => {
  const { EventEmitter } = require("node:events");
  const { Gemini } = require("../app/gemini");
  let frames = 0;
  class Slow extends EventEmitter {
    readyState = 1;
    bufferedAmount = 0;
    images = 0;
    send(json) {
      if (!json.includes("image/jpeg")) return;
      this.images++;
      this.bufferedAmount = 400000;
    }
    close() {}
  }
  const errors = [];
  const bot = new Gemini(
    "google-test",
    {
      provider: "gemini",
      model: "gemini-4-live",
      frame: async () => "data:image/jpeg;base64," + "A".repeat(4 + 4 * frames++),
      error: (m) => errors.push(m),
    },
    Slow,
  );
  t.after(() => bot.close());
  const ready = bot.voiceReady();
  bot.ws.emit("open");
  bot.ws.emit("message", Buffer.from('{"setupComplete":{}}'));
  await ready;
  bot.audio(Buffer.alloc(640));
  await new Promise((r) => setTimeout(r, 2300));
  bot.audio(Buffer.alloc(640));
  assert.equal(bot.ws.images, 1);
  assert.deepEqual(errors, []);
});

test("the singers in a Coke Studio title are used to find the lyrics", () => {
  const { parseYouTubeMeta, candidateScore } = require("../app/lyrics");
  const meta = parseYouTubeMeta(
    "Coke Studio Season 9 | Paar Chanaa De | Shilpa Rao & Noori",
    "Coke Studio Pakistan",
  );
  assert.equal(meta.title, "Paar Chanaa De");
  assert.equal(meta.artist, "");
  const song = (artistName) => ({
    trackName: "Paar Chanaa De",
    artistName,
    duration: 666,
    syncedLyrics: "[00:20.00] Paar chanaa de",
  });
  assert(candidateScore(song("Noori & Shilpa Rao"), meta.title, meta.people, 674.5) > 0);
  assert.equal(candidateScore(song("Somebody Else"), meta.title, meta.people, 674.5), -1);
});

function desktopWith(windows, front) {
  // Each window: { root, pid, name }. Points name the window by their x.
  const sent = [];
  const api = {
    front: () => front,
    under: (p) => p.x,
    root: (h) => windows[h]?.root || h,
    usable: (h) => !!windows[h],
    name: (h) => windows[h]?.name || "",
    pid: (h) => windows[h]?.pid || 0,
    client: (h, p) => ({ x: 5, y: p.y }),
    part: (h, p) => windows[h]?.part || 1,
    focused: () => 0,
    post: (h, message, w) => (sent.push([h, message, w]), true),
    raise: (h) => ((front = h), true),
    mouseHeld: () => false,
    covers: () => false,
  };
  return { api, sent, show: (h) => (front = h) };
}
const { OwnCursor } = require("../app/own-cursor");

test("Jarvis clicks and types in its window while the person uses another", async () => {
  const d = desktopWith(
    { 1: { pid: 10, name: "Chrome_WidgetWin_1" }, 2: { pid: 20, name: "Notepad" } },
    2,
  );
  const own = new OwnCursor({ api: d.api, self: 99 });
  assert.equal(await own.click({ x: 1, y: 7 }), true);
  assert.deepEqual(d.sent.map((m) => [m[0], m[1]]), [[1, 0x06], [1, 0x200], [1, 0x201], [1, 0x202]]);
  assert.equal(d.api.front(), 2);
  assert.equal(own.target(), 1);
  d.sent.length = 0;
  assert.equal(own.type("ह"), true);
  assert.equal(own.press("enter"), true);
  assert.deepEqual(d.sent, [[1, 0x102, "ह".charCodeAt(0)], [1, 0x100, 13], [1, 0x101, 13]]);
  // An app reads Ctrl from the real keyboard, so this one is not posted.
  assert.equal(own.press("primary+t"), false);
});

test("a window that takes only real input asks for the real mouse", async () => {
  const d = desktopWith(
    {
      1: { pid: 10, name: "Windows.UI.Core.CoreWindow" },
      2: { pid: 20, name: "Chrome_WidgetWin_1" },
      3: { pid: 99, name: "Chrome_WidgetWin_1" },
    },
    2,
  );
  const own = new OwnCursor({ api: d.api, self: 99 });
  assert.equal(await own.click({ x: 1, y: 1 }), false);
  assert.equal(await own.click({ x: 3, y: 1 }), false, "never Jarvis itself");
  own.stubborn.add(2);
  assert.equal(await own.click({ x: 2, y: 1 }), false);
  assert.equal(d.sent.length, 0);
});

test("Jarvis follows a window it opened, but not one the person clicked", async () => {
  const d = desktopWith(
    { 1: { pid: 10, name: "Chrome_WidgetWin_1" }, 2: { pid: 20, name: "Notepad" } },
    1,
  );
  const own = new OwnCursor({ api: d.api, self: 99 });
  own.work(1);
  await own.follow(async () => d.show(2));
  assert.equal(own.target(), 2);
  own.work(1);
  d.show(1);
  await own.follow(async () => {
    d.api.mouseHeld = () => true;
    await new Promise((done) => setTimeout(done, 50));
    d.show(2);
  });
  assert.equal(own.target(), 1);
});

test("after a click that was not sent, Jarvis has no place to type until the next one", async () => {
  const d = desktopWith({ 1: { pid: 10, name: "Chrome_WidgetWin_1" }, 2: { pid: 20, name: "Edit" } }, 2);
  const own = new OwnCursor({ api: d.api, self: 99 });
  assert.equal(own.aimAt({ x: 1, y: 1 }), 1);
  own.lost = true;
  own.target();
  assert.equal(own.lost, true);
  await own.click({ x: 1, y: 1 });
  assert.equal(own.lost, false);
});

test("the person gets the keyboard back when a click brings Jarvis's window up", async () => {
  for (const covered of [false, true]) {
    const d = desktopWith(
      { 1: { pid: 10, name: "Chrome_WidgetWin_1" }, 2: { pid: 20, name: "Notepad" } },
      2,
    );
    const post = d.api.post;
    d.api.post = (h, message, w) => (message === 0x202 && d.show(1), post(h, message, w));
    d.api.covers = () => covered;
    const own = new OwnCursor({ api: d.api, self: 99 });
    await own.click({ x: 1, y: 1 });
    assert.equal(d.api.front(), covered ? 1 : 2);
    assert.equal(own.target(), 1);
  }
});
test("asking to save something keeps it, wherever the request stands", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-test-"));
  const store = new MemoryStore(dir);
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const kept = (text, before) => {
    store.clearMemories();
    store.captureFromText(text, before);
    return store.getMemories().map((m) => m.text);
  };
  for (const [said, fact, before] of [
    ["Also save this in your memory. Our location is Chhatrapati Sambhajinagar.", "Our location is Chhatrapati Sambhajinagar"],
    ["Our location is Pune. Save this into memory.", "Our location is Pune"],
    ["Save in your memory that my exam is on Friday", "my exam is on Friday"],
    ["Please save my birthday is 4 May in your memory", "my birthday is 4 May"],
    ["Jarvis, remember that I like tea.", "I like tea"],
    ["save this into memory", "My sister is called Asha", "My sister is called Asha."],
    ["yaad rakhna ki kal meeting hai", "kal meeting hai"],
    ["kal meeting hai, yaad rakhna", "kal meeting hai"],
  ])
    assert.deepEqual(kept(said, before), [fact], said);
  for (const said of ["Do you remember my exam?", "save this into memory", "what is in your memory", "save the file", "how much memory is used"])
    assert.deepEqual(kept(said, "open chrome"), [], said);
  store.clearMemories();
  store.addMemory("Our location is Pune");
  store.addMemory("The user's location is Pune");
  assert.equal(store.getMemories().length, 1);
  store.addMemory("Their exam is on Monday");
  assert.equal(store.forget("my location")?.text.includes("Pune"), true);
  assert.equal(store.getMemories().length, 1);
  assert.equal(store.forget("favourite song"), null);
});
test("history is kept as separate chats, and one long old list is split", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-test-"));
  const { DatabaseSync } = require("node:sqlite");
  const old = new DatabaseSync(path.join(dir, "jarvis.db"));
  old.exec(`CREATE TABLE messages (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
    role TEXT NOT NULL, text TEXT NOT NULL, provider TEXT NOT NULL, at INTEGER NOT NULL)`);
  const base = Date.now() - 86400000;
  [["user", "hello", 0], ["assistant", "Hi", 1], ["user", "open the news page", 2], ["user", "play some music now", 40]].forEach(([role, text, m], i) =>
    old.prepare("INSERT INTO messages (id, role, text, provider, at) VALUES (?, ?, ?, '', ?)").run("m" + i, role, text, base + m * 60000));
  old.close();
  const store = new MemoryStore(dir);
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  assert.deepEqual(store.getChats().map((c) => c.title), ["play some music now", "open the news page"]);
  // A day later is another chat, and answers stay with their question.
  store.addMessage("user", "what is on my calendar");
  store.addMessage("assistant", "Nothing today");
  let chats = store.getChats();
  assert.equal(chats.length, 3);
  assert.equal(chats[0].current, true);
  assert.deepEqual(store.getChat(chats[0].id).map((m) => m.text), ["what is on my calendar", "Nothing today"]);
  store.newChat();
  store.addMessage("user", "a new subject please");
  assert.equal(store.getChats().length, 4);
  assert.doesNotMatch(store.describeForPrompt(), /calendar/);
  store.openChat(chats[2].id);
  store.addMessage("user", "and one more thing");
  chats = store.getChats();
  assert.equal(chats[0].title, "open the news page");
  assert.equal(chats[0].count, 4);
  // Starting Jarvis again starts a new chat.
  store.chat = null;
  assert.equal(store.getChats().some((c) => c.current), false);
  assert.equal(store.getChats("calendar").length, 1);
  assert.equal(store.getChats("100%").length, 0);
  store.deleteChat(chats[0].id);
  assert.equal(store.getChats().length, 3);
});
test("a tab is never a window, and spoken chess moves are moves", () => {
  for (const said of ["close this tab", "Close the current tab.", "ye tab band karo"])
    assert.deepEqual(win(said), { action: "tab", text: "close" }, said);
  assert.equal(win("Pawn to E5.").action, "chess_move");
  assert.equal(win("castle kingside").action, "chess_move");
  for (const said of ["king of pop", "play queen songs", "go to e4", "open chess"])
    assert.notEqual(win(said)?.action, "chess_move", said);
  const { validate } = require("../app/commands");
  assert.throws(() => validate([{ action: "tab", text: "explode" }]));
  assert.throws(() => validate([{ action: "drag", x: 1, y: 1 }]));
  assert.throws(() => validate([{ action: "chess_move", text: "win the game" }]));
  assert.throws(() => validate([{ action: "remember", text: "" }]));
});
test("a spoken move finds its squares, and an impossible one is refused", () => {
  const chess = require("../app/chess");
  const from = (fen, me = "w") => ({
    me,
    squares: fen.split("/").flatMap((row) =>
      [...row].flatMap((c) =>
        /\d/.test(c)
          ? Array(+c).fill(null)
          : [{ who: c === c.toUpperCase() ? "w" : "b", type: c.toUpperCase() }],
      ),
    ),
  });
  const play = (p, said) => {
    const m = chess.resolveMove(p, said);
    return chess.nameOf(m.from) + chess.nameOf(m.to);
  };
  const start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR";
  assert.equal(chess.legalMoves(from(start).squares, "w").length, 20);
  assert.equal(play(from(start), "pawn to e4"), "e2e4");
  assert.equal(play(from(start, "b"), "Pawn to E5"), "e7e5");
  assert.equal(play(from(start), "knight to f3"), "g1f3");
  assert.throws(() => play(from(start), "queen to d5"), /No queen/);
  assert.throws(() => play(from(start), "e7 to e5"), /no white piece/);
  const open = from("r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R");
  assert.equal(play(open, "castle"), "e1g1");
  assert.equal(play(open, "bishop takes f7"), "c4f7");
  assert.throws(() => play(open, "O-O-O"), /not possible/);
  // Two knights reach d2: ask which. A pinned piece does not move.
  assert.throws(() => play(open, "knight to d2"), /More than one knight/);
  assert.equal(play(open, "Nbd2"), "b1d2");
  assert.throws(() => play(from("4r2k/8/8/8/8/8/4N3/4K3"), "knight to c3"), /No knight/);
  // A piece style never seen before: pawns still work, others need squares.
  const blind = from(start);
  blind.squares = blind.squares.map((p) => p && { ...p, type: "" });
  assert.equal(play(blind, "e4"), "e2e4");
  assert.equal(play(blind, "g1 to f3"), "g1f3");
  assert.throws(() => play(blind, "Nf3"), /both squares/);
});
test("news topics are found in the request", () => {
  const { newsTopic } = require("../app/web-news");
  assert.equal(newsTopic("Tell me the latest news"), "");
  assert.equal(newsTopic("What is the news about cricket today?"), "cricket");
  assert.equal(newsTopic("latest news of India"), "india");
});
test("activity keeps each request with its steps and how it ended", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-test-"));
  let store = new MemoryStore(dir);
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  // Spoken: the steps come first, the words at the end.
  store.noteStep("Opening Chrome");
  store.noteStep("Opening Chrome");
  store.noteAsk("open chrome");
  store.endRun("done", "Chrome is open");
  // Typed: the words come first.
  store.noteAsk("play music");
  store.noteAsk("play music");
  store.noteStep("Clicking · Play");
  store.endRun("problem", "No player");
  store.endRun("done");
  store.noteAsk("unfinished");
  store.close();
  store = new MemoryStore(dir);
  assert.deepEqual(
    store.getActivity().map((r) => [r.ask, r.status, r.steps]),
    [
      ["unfinished", "stopped", []],
      ["play music", "problem", ["Clicking · Play"]],
      ["open chrome", "done", ["Opening Chrome"]],
    ],
  );
  store.clearActivity();
  assert.equal(store.getActivity().length, 0);
  const m = store.addMemory("I live in Pune");
  assert.equal(store.editMemory(m.id, "I live in Mumbai"), true);
  assert.equal(store.getMemories()[0].text, "I live in Mumbai");
});

test("quiet and hands-off last until the person asks again", () => {
  const { Mood } = require("../app/mood");
  const m = new Mood();
  assert.equal(m.hear("shut up").quiet, true);
  assert.equal(m.hear("knight to f3").quiet, true);
  assert.equal(m.hear("what is the time?").quiet, false);
  assert.equal(m.hear("Kuchh bol mat diyo").quiet, true);
  assert.equal(m.hear("you can talk").quiet, false);
  assert.equal(m.hear("I'm playing").handsOff, true);
  assert.equal(m.hear("play and win the game").handsOff, false);
  assert.equal(m.hear("don't play and win the game").handsOff, true);
});
test("chooses a sound move, and only calls a computer page one", () => {
  const chess = require("../app/chess");
  const f = (x) =>
    x.split("/").flatMap((r) =>
      [...r].flatMap((c) => (/\d/.test(c) ? Array(+c).fill(null) : [{ who: c === c.toUpperCase() ? "w" : "b", type: c.toUpperCase() }])),
    );
  const best = (fen) => {
    const m = chess.bestMove(f(fen), "w");
    return chess.nameOf(m.from) + chess.nameOf(m.to);
  };
  assert.equal(best("6k1/5ppp/8/8/8/8/5PPP/R5K1"), "a1a8");
  assert.equal(best("4k3/8/8/3q4/8/2N5/8/4K3"), "c3d5");
  assert.equal(chess.againstComputer("Play Chess Online Against the Computer - Chess.com"), true);
  assert.equal(chess.againstComputer("Play Chess Online - Chess.com"), false);
});

test("finds a song by the singer or film its title names", () => {
  const { candidateScore, parseYouTubeMeta } = require("../app/lyrics");
  const title = "Eetha - Ji Ji Re Ji | Shraddha Kapoor | Ajay-Atul";
  const meta = parseYouTubeMeta(title, "Maddock Films");
  const song = (artistName, albumName) => ({
    trackName: "Ji Ji Re Ji", artistName, albumName, duration: 346, syncedLyrics: "[00:01.00]la",
  });
  const score = (item) => candidateScore(item, meta.title, meta.artist, 350, { raw: meta.raw });
  assert.ok(score(song("Ajay-Atul", "Eetha")) >= 52);
  assert.equal(score(song("Someone Else", "Another Film")), -1);
});

test("YouTube's own captions are not drawn twice", () => {
  const { EventEmitter } = require("node:events");
  const { SpeechCaptions } = require("../app/captions");
  const told = [], shown = [];
  const stdout = Object.assign(new EventEmitter(), { setEncoding() {} });
  const stdin = Object.assign(new EventEmitter(), { writable: true, write: (x) => told.push(JSON.parse(x).title) });
  const c = new SpeechCaptions({
    onCaption: (text, inVideo) => shown.push([text, inVideo]),
    start: () => Object.assign(new EventEmitter(), { stdout, stdin, kill() {} }),
  });
  c.want(true, "One");
  c.missing = false;
  if (process.platform !== "win32") return;
  stdout.emit("data", '{"type":"youtube","text":"namaste"}\n{"type":"caption","text":"hello"}\n');
  c.want(true, "Two");
  c.want(false);
  stdout.emit("data", '{"type":"caption","text":"late"}\n');
  c.stop();
  assert.deepEqual(told, ["One", "Two"]);
  assert.deepEqual(shown.filter(([t]) => t), [["namaste", true], ["hello", false]]);
});

test("reads the songs of an album from the video's description", async () => {
  const { tracks, SongFinder } = require("../app/album");
  const text = "Track List:\n00:01 – FILM - ONE LOVE\n03:30 – Two Hearts\n1:07:00 - Three\n\nSong - One Love\nMusic : A Composer\nSinger - Some Singer\n";
  const list = tracks(text, 4200);
  assert.deepEqual(list.map((t) => [t.start, t.end]), [[1, 210], [210, 4020], [4020, 4200]]);
  assert.deepEqual(list[0].names, ["A Composer", "Some Singer"]);
  assert.deepEqual(tracks("Recorded at 10:30\nThanks", 900), []);
  const asked = [];
  const finder = new SongFinder({
    about: async () => text,
    lyrics: { find: async (q) => (asked.push(q), [{ t: 5, text: "la" }]) },
  });
  const { tracks: found } = await finder.open({ title: "Film Full Album | Star", duration: 4200 });
  assert.equal(asked.length, 0);
  assert.equal(finder.at(300), found[1]);
  assert.equal((await finder.track(found[1]))[0].t, 215);
});

test("Google captions: sound goes out once connected, words come back", () => {
  const { EventEmitter } = require("node:events");
  const { GoogleCaptions } = require("../app/google-captions");
  let clock = 0;
  const sockets = [], words = [], failed = [];
  const g = new GoogleCaptions({
    key: () => "test key",
    now: () => clock,
    onText: (t) => words.push(t),
    onFail: (r) => failed.push(r),
    open: () => {
      const ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, sent: [], close() {} });
      ws.send = (m) => ws.sent.push(JSON.parse(m));
      sockets.push(ws);
      return ws;
    },
  });
  g.sound("AAAA");
  const [ws] = sockets;
  ws.emit("open");
  assert.equal(ws.sent.length, 1);
  assert.deepEqual(ws.sent[0].setup.generationConfig.responseModalities, ["TEXT"]);
  ws.emit("message", '{"setupComplete":{}}');
  assert.equal(ws.sent[1].realtimeInput.audio.data, "AAAA");
  ws.emit("message", '{"serverContent":{"interimInputTranscription":{"text":"नमस्ते  दोस्तों"}}}');
  assert.deepEqual(words, ["नमस्ते दोस्तों"]);
  g.close();
  // Refused twice: say so, and don't keep asking.
  for (let i = 0; i < 2; i++) {
    clock += 1e6;
    g.sound("AAAA");
    sockets.at(-1).emit("close", 1008);
  }
  g.sound("AAAA");
  assert.equal(sockets.length, 3);
  assert.deepEqual(failed, ["closed 1008"]);
});

test("Jarvis sleeps only when nobody has used it for the chosen time", () => {
  const { Sleeper, minutes } = require("../app/sleep");
  let clock = 0, after, inUse = false, slept = 0;
  const s = new Sleeper({ after: () => after, inUse: () => inUse, sleep: () => slept++, now: () => clock });
  const pass = (min) => ((clock += min * 60000), s.check());
  pass(9.9);
  assert.equal(slept, 0);
  inUse = true; // music, a task or its window
  pass(100);
  inUse = false;
  pass(9);
  s.touch(); // the phone looked
  pass(9);
  assert.equal(slept, 0);
  after = 0;
  pass(1000);
  assert.equal(slept, 0);
  after = 5;
  s.touch();
  pass(5);
  assert.equal(slept, 1);
  // A broken setting falls back to ten minutes, never to at once.
  assert.deepEqual([minutes(undefined), minutes(-1), minutes("5"), minutes(0)], [10, 10, 10, 0]);
});

test("nothing in Jarvis listens for its name any more", () => {
  const fs = require("node:fs");
  const dir = path.join(__dirname, "../app");
  for (const f of ["jiwa.js", "main.js", "jiwa.html", "jiwa-view.js", "phone-link.js"])
    assert.doesNotMatch(fs.readFileSync(path.join(dir, f), "utf8"), /wake_ear|wake\.ps1|Hey Jarvis/, f);
  // Said or typed out of habit, the name is still dropped.
  const { translateCommand } = require("../app/jiwa-commands");
  assert.equal(translateCommand("Hey Jarvis, scroll down"), "scroll down");
  assert.equal(translateCommand("ok jarvis scroll down"), "scroll down");
});

test("one key turns Jarvis on and off, and holding it is one press", () => {
  const { JarvisKey } = require("../app/jarvis-key");
  const keys = new Map(), did = [];
  let clock = 1000, active = false;
  const key = new JarvisKey(
    { register: (k, f) => k !== "F8" && !!keys.set(k, f), unregister: (k) => keys.delete(k) },
    { active: () => active, on: () => did.push("on"), off: () => did.push("off"), now: () => clock },
  );
  assert.ok(key.set("F9"));
  keys.get("F9")();
  active = true;
  clock += 100;
  keys.get("F9")();
  clock += 1000;
  keys.get("F9")();
  assert.deepEqual(did, ["on", "off"]);
  assert.equal(key.set("F8"), false);
  assert.ok(keys.has("F9"));
  assert.equal(key.set("Control+C"), false);
  assert.ok(key.set("off"));
  assert.equal(keys.size, 0);
});

test("only two quick Ctrl taps alone count, in Jarvis and in its helper", (t) => {
  const { CtrlTaps } = require("../app/jarvis-key");
  // [ctrl down at, up at, another key down during]
  const cases = [
    [[[0, 80], [200, 280]], 1],
    [[[0, 80], [700, 780]], 0], // too slow
    [[[0, 400], [500, 580]], 0], // held
    [[[0, 80, "c"], [200, 280, "v"]], 0], // Ctrl+C, Ctrl+V
    [[[0, 80], [200, 280, "c"]], 0],
    [[[0, 80], [200, 280], [400, 480]], 1], // three taps are one double
    [[[0, 80]], 0],
  ];
  const run = (taps, sample) => {
    let n = 0;
    for (let now = 0; now < 1500; now += 15) {
      const at = taps.find(([a, b]) => now >= a && now < b);
      if (sample(!!at, !!at?.[2] && now > at[0] + 20 && now < at[1] - 15, now)) n++;
    }
    return n;
  };
  for (const [taps, wanted] of cases) {
    const c = new CtrlTaps();
    assert.equal(run(taps, (held, other, now) => c.sample(held, () => other, now)), wanted, JSON.stringify(taps));
  }
  if (process.platform !== "win32") return;
  const { spawnSync } = require("node:child_process");
  const code = `import sys, json; sys.path.insert(0, r"${path.join(__dirname, "../app/helper")}"); import key_watch as k
for taps, wanted in json.loads(sys.argv[1]):
    c = k.CtrlTaps(); n = 0
    for now in range(0, 1500, 15):
        at = next((x for x in taps if x[0] <= now < x[1]), None)
        o = bool(at and len(at) > 2 and at[0] + 20 < now < at[1] - 15)
        n += c.sample(bool(at), lambda: o, now / 1000)
    print(n == wanted)`;
  const { status, stdout } = spawnSync("python", ["-B", "-c", code, JSON.stringify(cases)], { encoding: "utf8" });
  if (status !== 0) return t.skip("no Python here");
  assert.deepEqual(stdout.trim().split(/\s+/), cases.map(() => "True"));
});

test("lyrics and captions come back in the notch while Jarvis listens", () => {
  const source = require("node:fs").readFileSync(path.join(__dirname, "../app/notch-ui.js"), "utf8");
  const code = source.slice(source.indexOf('let talk = ""'), source.indexOf("function getLyricSlice()"));
  const state = { mode: "idle", userSaid: "" };
  const shown = new Function("state", "wordsNow", code + "; return wordsShown;")(state, () => "la la la");
  assert.equal(shown(0), "la la la");
  Object.assign(state, { mode: "listening", userSaid: "Not this." });
  assert.equal(shown(1000), "");
  assert.equal(shown(5900), "");
  assert.equal(shown(6100), "la la la");
  state.userSaid = "Next one";
  assert.equal(shown(7000), "");
  state.mode = "working";
  assert.equal(shown(20000), "");
});

test("captions find the line in lyrics without times, across Hindi and English letters", () => {
  const { Follower } = require("../app/follow");
  const lines = [
    "Nit khair manga sohnia main teri",
    "Dua na koi hor mangdi",
    "Tere pairan ch akheer hove meri",
    "Dua na koi hor mangdi",
    "Tere pyar ditta jadon da sahara ve",
  ].map((text) => ({ text, plain: true }));
  const f = new Follower(lines);
  assert.equal(f.hear("[संगीत]"), -1);
  assert.equal(f.hear("नित खैर मंगा सोणया मैं तेरी"), 0);
  assert.equal(f.hear("नित खैर मंगा सोणया मैं तेरी दुआ ना कोई होर मंगदी"), 1);
  assert.equal(f.hear("tere pairan ch akheer hove meri"), 2);
  assert.equal(f.hear("dua na koi hor mangdi"), 3);
  assert.equal(f.hear("subscribe to our channel for more videos"), -1);
  assert.equal(f.hear("तेरे प्यार दित्ता जदों दा सहारा वे"), 4);
});

test("the singer's name is never taken for the song title", async () => {
  const { Lyrics } = require("../app/lyrics");
  const real = global.fetch;
  const asked = [];
  const singer = "Nusrat Fateh Ali Khan";
  const wrong = { trackName: `Tere Nahi Khayal Bhulde With ${singer}`, artistName: singer, duration: 960, plainLyrics: "wrong song" };
  let right = null;
  global.fetch = async (url) => {
    const q = new URL(url).searchParams.get("q") || "";
    asked.push(q);
    const list = q === `${singer} Akhiyan Udeek` && right ? [wrong, right] : q ? [wrong] : [];
    return { ok: true, status: 200, json: async () => list };
  };
  const find = () =>
    new Lyrics({ file: require("node:path").join(require("node:os").tmpdir(), `ly-${Math.random()}.json`) }).find({
      title: `Akhiyan Udeek Dian - Ustad ${singer} - OSA Official HD Video`,
      artist: "Oriental Star Agencies Ltd",
      duration: 1206,
    });
  try {
    assert.equal(await find(), null);
    assert.ok(!asked.includes(singer));
    right = { trackName: "Akhiyan Udeek Diyan", artistName: singer, duration: 1326, plainLyrics: "right song" };
    assert.equal((await find())[0].text, "right song");
  } finally {
    global.fetch = real;
  }
});

test("Space in a full-screen game is not for Jarvis, and never hides the notch", () => {
  const main = require("node:fs").readFileSync(require("node:path").join(__dirname, "../app/main.js"), "utf8");
  const watch = main.slice(main.indexOf("function updateSpaceWatch"), main.indexOf("updateSpaceWatch();\n"));
  assert.equal(watch.split("driver.wholeScreen?.()").length, 3);
  assert.ok(watch.indexOf("jarvisKey.off() : jarvisKey.on()") < watch.indexOf("open();"));
});

test("the notch reaches every edge of the screen, stays there and opens inwards", () => {
  const p = require("../app/notch-place");
  const screen = { x: 0, y: 0, width: 1536, height: 864 };
  const area = { ...screen, height: 816 };
  const pill = { w: 290, h: 34 };
  for (const [x, y, h, v] of [
    [0, 0, "left", "top"],
    [1246, 0, "right", "top"],
    [0, 830, "left", "bottom"],
    [1246, 830, "right", "bottom"],
    [600, 830, "center", "bottom"],
    [0, 300, "left", "top"],
  ]) {
    const at = p.placeFor({ x, y, ...pill }, screen, area);
    assert.deepEqual([at.h, at.v], [h, v]);
    const now = p.notchAt(p.windowAt(at), at, pill);
    assert.deepEqual([now.x, now.y], [x, y]);
    const open = p.notchAt(p.windowAt(at), at, { w: 430, h: 456 });
    assert.deepEqual(p.keepOn(open, screen), open);
    assert.deepEqual(p.fit(at, screen), at);
  }
  // Near the taskbar it rests on it.
  assert.equal(p.placeFor({ x: 600, y: 776, ...pill }, screen, area).y, 816);
  assert.equal(p.upgrade({ x: 928, y: 63 }).x, 1188);
  assert.equal(p.upgrade(null), null);
});

test("a video title with other spelling and more words still finds its song", () => {
  const { candidateScore, parsePlain } = require("../app/lyrics");
  const song = { trackName: "Tere Bin Nahin Lagda", artistName: "Nusrat Fateh Ali Khan", duration: 437, plainLyrics: "x" };
  const score = (item, title = "Tere Bin Nahi Lagda Dil Mera Dholna") =>
    candidateScore(item, title, "Nusrat Fateh Ali Khan", 426, { isQawwali: true });
  assert.ok(score(song) >= 52);
  assert.equal(score({ ...song, trackName: "Sanware Tere Bin Jiya" }), -1);
  assert.equal(score({ ...song, trackName: "Tere Bin" }, "Tere Bina Zindagi Se"), -1);
  assert.deepEqual(parsePlain("Tere Bin Nahin Lagda Lyrics\nFirst line").map((l) => l.text), ["First line"]);
});

test("a title with the singer and \"Lyrics in Description\" in it still finds its song", () => {
  const { parseYouTubeMeta, candidateScore } = require("../app/lyrics");
  const m = parseYouTubeMeta(
    "Aisa Banna Sanwarna Mubarak Tumhe    Nusrat Fateh Ali Khan    Lyrics in Description",
    "nusrat fateh ali khan official",
  );
  assert.equal(m.title, "Aisa Banna Sanwarna Mubarak Tumhe");
  assert.equal(m.artist, "nusrat fateh ali khan");
  const item = { trackName: "Aisa Banna Sanwarna Mubarik Tumhen", artistName: "Nusrat Fateh Ali Khan", duration: 1048, syncedLyrics: "x" };
  const score = (x) => candidateScore(x, m.title, m.artist, 1048, { isQawwali: true, raw: m.raw });
  assert.ok(score(item) >= 52);
  assert.equal(score({ ...item, trackName: "Mera Piya Ghar Aaya" }), -1);
});

test("the singer named in a title is the artist, never a song of another name", () => {
  const { parseYouTubeMeta } = require("../app/lyrics");
  const m = parseYouTubeMeta(
    "Woh Bhi Apne Na Hue Dil Bhi Gaya Haathon Se __ Urdu Lyrics __ Nusrat Fateh Ali Khan",
    "Sufyan Naru",
  );
  assert.equal(m.title, "Woh Bhi Apne Na Hue Dil Bhi Gaya Haathon Se");
  assert.equal(m.artist, "Nusrat Fateh Ali Khan");
  assert.deepEqual(m.parts, [m.title, m.artist]);
});

test("an option in a dropdown is chosen by name, never by guessing", () => {
  const { validate, tool } = require("../app/commands");
  const { report } = require("../app/choose");
  assert.ok(tool.parameters.properties.steps.items.properties.action.enum.includes("choose"));
  const step = { action: "choose", target: "Add role...", text: "Institution Admin", x: 500, y: 400, effect: "none" };
  validate([step]);
  assert.equal(step.target, "Add role...");
  assert.throws(() => validate([{ action: "choose", target: "Role", effect: "none" }]), /option/);
  const wanted = { target: "Role", option: "Institute Admin" };
  assert.equal(report({ state: "ok", chosen: "Institution Admin" }, wanted).done, true);
  const missing = report({ state: "missing", names: ["Admin", "Institution Admin"] }, wanted);
  assert.equal(missing.done, false);
  assert.match(missing.text, /Admin, Institution Admin/);
  assert.equal(report({ state: "none", names: [] }, wanted).done, false);
});

test("a dropdown is worked by Windows itself, with the names sent as data only", async () => {
  const { choose } = require("../app/choose");
  const { EventEmitter } = require("node:events");
  let args,
    sent = "";
  const wanted = { handle: 7, target: "Role", option: "'; calc #" };
  const result = await choose(wanted, (file, list) => {
    args = [file, ...list].join(" ");
    const child = new EventEmitter();
    child.kill = () => {};
    child.stdout = Object.assign(new EventEmitter(), { setEncoding: () => child.stdout });
    child.stdin = Object.assign(new EventEmitter(), {
      end(text) {
        sent = text;
        child.stdout.emit("data", '{"state":"ok"}\n');
        child.emit("close");
      },
    });
    return child;
  });
  assert.equal(result.state, "ok");
  assert.ok(!args.includes("calc") && args.length < 32000);
  const [program, request] = sent.trim().split("\n").map((l) => Buffer.from(l, "base64").toString());
  assert.ok(!program.includes("calc"));
  assert.equal(JSON.parse(request).option, wanted.option);
});

test("a drawing window loads its page with the first message and loses none", () => {
  const { loadLater } = require("../app/later");
  const sent = [], loaded = [];
  let ready;
  const win = {
    webContents: { send: (...m) => sent.push(m), once: (_, fn) => (ready = fn) },
    loadFile: (file) => loaded.push(file),
  };
  loadLater(win, "a.html", { skip: ["clear"] });
  win.webContents.send("clear");
  assert.deepEqual(loaded, []);
  win.webContents.send("mark", 1);
  win.webContents.send("clear");
  assert.deepEqual([loaded, sent], [["a.html"], []]);
  ready();
  win.webContents.send("mark", 2);
  assert.deepEqual(sent, [["mark", 1], ["clear"], ["mark", 2]]);
});
