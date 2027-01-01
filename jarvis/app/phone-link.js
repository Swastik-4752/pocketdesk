// The way in for the phone. PocketDesk, which runs on this PC and lets in only
// paired phones, passes their requests on through a private Windows pipe. The
// pipe is not on the network, and every request needs the secret that Jarvis
// writes to its own folder at each start.
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const MAX_BODY = 16 * 1024;
const MAX_TEXT = 1500;
// What the phone may do besides asking, with a check for each value. Keys,
// logins and the screens that ask for them stay on this PC.
const none = (v) => v === undefined || v === null;
const yesNo = (v) => typeof v === "boolean";
const text = (max) => (v) => typeof v === "string" && !!v.trim() && v.length <= max;
const oneOf = (...list) => (v) => list.includes(v);
const actions = {
  listen: none,
  mute: none,
  "show-notch": none,
  "hide-notch": none,
  "show-app": none,
  "more-settings": none,
  quit: none,
  "media-toggle": none,
  "media-next": none,
  "media-prev": none,
  "media-seek": (v) => Number.isFinite(v) && v >= 0,
  "lyrics-offset": oneOf(-0.5, 0, 0.5),
  "sync-vocal": none,
  "toggle-subtitles": none,
  "toggle-google-captions": none,
  system: text(40),
  "open-project": text(400),
  "open-web": text(1500),
  youtube: (v) => typeof v === "string" && v.length <= 300,
  compose: (v) =>
    !!v &&
    typeof v === "object" &&
    [["to", 320], ["subject", 300], ["body", 4000]].every(
      ([name, max]) => typeof v[name] === "string" && v[name].length <= max,
    ),
  "add-memory": text(400),
  "edit-memory": (v) => !!v && typeof v === "object" && text(80)(v.id) && text(400)(v.text),
  "delete-memory": text(80),
  "clear-memory": none,
  "open-chat": text(80),
  "delete-chat": text(80),
  "clear-chats": none,
  "clear-activity": none,
  sleepAfter: oneOf(0, 5, 10, 30, 60),
  jarvisKey: text(20),
  theme: oneOf("light", "dark", "system"),
  sound: yesNo,
  speak: yesNo,
  liveReplies: yesNo,
  spaceShortcuts: yesNo,
  routine: yesNo,
  shareControls: yesNo,
  shareDesktop: yesNo,
  combo: (v) => Array.isArray(v) && v.length > 0 && v.length <= 3 && v.every(text(40)),
  "test-voice": none,
  "open-voice": none,
  "task-file": text(1000),
  "forget-file": none,
};
const VIEWS = ["music", "art", "pc", "news", "chats", "chat", "memory", "activity", "settings", "projects", "github"];

function same(a, b) {
  const hash = (s) => crypto.createHash("sha256").update(String(s)).digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
}
const problem = (status, message) => Object.assign(Error(message), { status });

async function readBody(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > MAX_BODY) throw problem(413, "That is too long");
    parts.push(part);
  }
  if (!size) return {};
  let body;
  try {
    body = JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw problem(400, "Bad request");
  }
  return body && typeof body === "object" ? body : {};
}

// Questions that Jarvis asks in a window. The window and the phone show the
// same one, and the first answer counts.
class Questions {
  constructor(show) {
    this.show = show;
    this.open = null;
  }
  // `options` are those of a message box: Cancel first, then the action.
  async ask(options) {
    const closer = new AbortController();
    const question = {
      id: crypto.randomUUID(),
      text: options.message,
      detail: options.detail || "",
      yes: options.buttons[1],
    };
    let fromPhone;
    const phone = new Promise((resolve) => (fromPhone = resolve));
    question.answer = (yes) => {
      if (this.open === question) this.open = null;
      fromPhone(yes === true ? 1 : 0);
      closer.abort();
    };
    this.open = question;
    try {
      return {
        response: await Promise.race([
          phone,
          this.show({ ...options, signal: closer.signal }).then((r) => r.response),
        ]),
      };
    } finally {
      if (this.open === question) this.open = null;
    }
  }
  get current() {
    if (!this.open) return null;
    const { id, text, detail, yes } = this.open;
    return { id, text, detail, yes };
  }
  // An answer belongs to one question. A late tap must not confirm the next.
  answer(id, yes) {
    if (!this.open || typeof id !== "string" || this.open.id !== id) return false;
    this.open.answer(yes === true);
    return true;
  }
}

// `jarvis` does the work: state(), say(text), stop(), carryOn(),
// newChat(), answer(id, yes), view(name, query) and do(action, value).
class PhoneLink {
  constructor(dir, jarvis) {
    this.file = path.join(dir, "phone-link.json");
    this.jarvis = jarvis;
    this.secret = crypto.randomBytes(32).toString("base64url");
    const name = "jarvis-phone-" + crypto.randomBytes(8).toString("hex");
    this.pipe =
      process.platform === "win32" ? "\\\\.\\pipe\\" + name : path.join(dir, name + ".sock");
  }
  start() {
    this.server = http.createServer((req, res) => this.handle(req, res));
    this.server.on("error", (error) => console.error("Phone link failed", error.code));
    return new Promise((resolve) => {
      this.server.once("error", () => resolve(false));
      this.server.listen(this.pipe, () => {
        try {
          fs.writeFileSync(
            this.file,
            JSON.stringify({ pipe: this.pipe, secret: this.secret, pid: process.pid }),
            { mode: 0o600 },
          );
          resolve(true);
        } catch (error) {
          console.error("Phone link failed", error.code);
          this.server.close();
          resolve(false);
        }
      });
    });
  }
  close() {
    this.server?.close();
    this.server?.closeAllConnections?.();
    try {
      // Another Jarvis may have written its own by now.
      if (JSON.parse(fs.readFileSync(this.file, "utf8")).secret === this.secret)
        fs.unlinkSync(this.file);
    } catch {}
  }
  async handle(req, res) {
    let status = 200,
      out;
    try {
      if (!same(req.headers["x-jarvis-secret"] || "", this.secret))
        throw problem(401, "Not allowed");
      out = await this.route(req);
    } catch (error) {
      status = error.status || 500;
      out = { error: error.status ? error.message : "Jarvis could not do that" };
      if (!error.status) console.error("Phone request failed", error?.name);
    }
    res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(out ?? { ok: true }));
  }
  async route(req) {
    const what = req.method + " " + req.url;
    if (what === "GET /state") return this.jarvis.state();
    const url = new URL(req.url, "http://jarvis");
    const view = /^\/view\/([a-z]+)$/.exec(url.pathname)?.[1];
    if (req.method === "GET" && VIEWS.includes(view))
      return this.jarvis.view(view, Object.fromEntries(url.searchParams));
    if (req.method !== "POST") throw problem(404, "Unknown request");
    const body = await readBody(req);
    if (what === "POST /say") {
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) throw problem(400, "Say or type something first");
      if (text.length > MAX_TEXT) throw problem(400, "Use up to 1,500 characters");
      const refused = await this.jarvis.say(text);
      if (refused) throw problem(409, refused);
      return;
    }
    if (what === "POST /stop") return void (await this.jarvis.stop());
    if (what === "POST /carry-on") {
      if (!(await this.jarvis.carryOn())) throw problem(409, "There is nothing to carry on with");
      return;
    }
    if (what === "POST /new-chat") return void (await this.jarvis.newChat());
    if (what === "POST /do") {
      if (!Object.hasOwn(actions, body.op)) throw problem(400, "Unknown action");
      if (!actions[body.op](body.value)) throw problem(400, "That value does not work here");
      let said;
      try {
        said = await this.jarvis.do(body.op, body.value);
      } catch (error) {
        throw problem(409, String(error?.message || "Jarvis could not do that").slice(0, 300));
      }
      return { ok: true, said: typeof said === "string" ? said : "" };
    }
    if (what === "POST /answer") {
      if (!this.jarvis.answer(body.id, body.yes === true))
        throw problem(409, "That question is over");
      return;
    }
    throw problem(404, "Unknown request");
  }
}

module.exports = { PhoneLink, Questions, actions };
