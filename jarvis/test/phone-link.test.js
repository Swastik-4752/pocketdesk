const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { PhoneLink, Questions } = require("../app/phone-link");

const box = { message: "Shut down this PC?", detail: "Save", buttons: ["Cancel", "Shut down"] };
// Like Electron's message box: aborting closes it, which counts as Cancel.
const windowBox = () => {
  const w = {};
  w.show = (o) =>
    new Promise((r) => {
      w.signal = o.signal;
      w.click = (response) => r({ response });
      o.signal.addEventListener("abort", () => r({ response: 0 }));
    });
  return w;
};

test("a yes on the phone counts and closes the window", async () => {
  const w = windowBox();
  const q = new Questions(w.show);
  const asked = q.ask(box);
  assert.equal(q.current.yes, "Shut down");
  assert.equal(q.answer(q.current.id, true), true);
  assert.deepEqual(await asked, { response: 1 });
  assert.equal(w.signal.aborted, true);
  assert.equal(q.current, null);
});

test("the window's answer counts, and a late or wrong tap does nothing", async () => {
  const w = windowBox();
  const q = new Questions(w.show);
  const first = q.ask(box);
  const { id } = q.current;
  w.click(0);
  assert.deepEqual(await first, { response: 0 });
  const second = q.ask(box);
  assert.equal(q.answer(id, true), false);
  assert.equal(q.answer(undefined, true), false);
  assert.ok(q.current);
  q.answer(q.current.id, "yes");
  assert.deepEqual(await second, { response: 0 });
});

test("the pipe needs the secret, checks requests and passes them on", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "phone-link-"));
  const calls = [];
  const link = new PhoneLink(dir, {
    state: () => ({ mode: "idle" }),
    say: async (t) => (calls.push(t), t === "busy" ? "Answer the question first" : undefined),
    stop: () => calls.push("STOP"),
    carryOn: async () => false,
    newChat() {},
    view: (name, query) => ({ name, ...query }),
    do: async (op, value) => {
      if (op === "sleepAfter") throw Error("Stop the current task first.");
      calls.push([op, value]);
      return "Done";
    },
    answer: (id) => id === "now",
  });
  assert.equal(await link.start(), true);
  const { pipe, secret } = JSON.parse(fs.readFileSync(link.file, "utf8"));
  const send = (method, url, body, key = secret) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        { socketPath: pipe, method, path: url, headers: { "x-jarvis-secret": key } },
        (res) => {
          let text = "";
          res.on("data", (c) => (text += c));
          res.on("end", () => resolve([res.statusCode, JSON.parse(text)]));
        },
      );
      req.on("error", reject);
      req.end(body && JSON.stringify(body));
    });
  assert.equal((await send("GET", "/state", null, "wrong"))[0], 401);
  assert.equal((await send("POST", "/say", { text: "x" }, ""))[0], 401);
  assert.deepEqual(await send("GET", "/state"), [200, { mode: "idle" }]);
  assert.equal((await send("POST", "/say", { text: " open notepad " }))[0], 200);
  assert.equal((await send("POST", "/say", { text: " " }))[0], 400);
  assert.equal((await send("POST", "/say", { text: "a".repeat(1501) }))[0], 400);
  assert.deepEqual(await send("POST", "/say", { text: "busy" }), [409, { error: "Answer the question first" }]);
  assert.deepEqual(await send("GET", "/view/chat?id=a%20b"), [200, { name: "chat", id: "a b" }]);
  assert.equal((await send("GET", "/view/keys"))[0], 404);
  assert.deepEqual(await send("POST", "/do", { op: "sound", value: true }), [200, { ok: true, said: "Done" }]);
  for (const bad of [
    { op: "constructor" },
    { op: "key", value: "x" },
    { op: "sound", value: "yes" },
    { op: "sleepAfter", value: 7 },
    { op: "media-seek", value: -1 },
    { op: "combo", value: [] },
    { op: "compose", value: { to: "a@b.co" } },
    { op: "edit-memory", value: { id: "1" } },
  ])
    assert.equal((await send("POST", "/do", bad))[0], 400, bad.op);
  assert.deepEqual(await send("POST", "/do", { op: "sleepAfter", value: 10 }), [409, { error: "Stop the current task first." }]);
  assert.equal((await send("POST", "/answer", { id: "old", yes: true }))[0], 409);
  assert.equal((await send("POST", "/answer", { id: "now", yes: true }))[0], 200);
  assert.equal((await send("POST", "/carry-on"))[0], 409);
  assert.equal((await send("POST", "/stop"))[0], 200);
  assert.equal((await send("POST", "/settings", {}))[0], 404);
  assert.deepEqual(calls, ["open notepad", "busy", ["sound", true], "STOP"]);
  link.close();
  assert.equal(fs.existsSync(link.file), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("every phone action is one that Jarvis knows", () => {
  const { actions } = require("../app/phone-link");
  const read = (f) => fs.readFileSync(path.join(__dirname, "../app", f), "utf8");
  const main = read("main.js");
  const known = main + read("jiwa.js");
  for (const op of Object.keys(actions))
    assert.ok(
      known.includes(`"${op}"`) || known.includes(`op === '${op}'`),
      op + " is not handled",
    );
  // The list of settings for the phone must never grow a key.
  const list = /settings\(\) \{[\s\S]*?return \{ \.\.\.out/.exec(main)[0];
  assert.doesNotMatch(list, /api_?key|secret|token/i);
});
