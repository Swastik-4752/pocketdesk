const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// Chat history, long-term memory and what Jarvis did, in one SQLite database
// on this computer. Older versions kept two JSON files; they are imported once.
const tidy = (value) =>
  String(value || "")
    .replace(/^[\s,.:;-]+/, "")
    .replace(/[\s,.!?।]+$/u, "")
    .trim();
// A request to keep something, and words that only point at it.
const wants =
  /\b(?:save|store|add|put|keep|note|remember|write|record)\b.*\b(?:memory|mind)\b|\bmemory\b.*\b(?:save|store|add|rakh\w*|daal\w*|dal\w*|likh\w*)\b|^(?:please |also |and )*(?:remember|save|store|note) (?:this|it|that)(?: down| too| also)?[.!]?$|मेमोरी.*(?:सेव|रख|डाल|लिख)/iu;
const pointing =
  /^(?:(?:also|please|and|ok(?:ay)?|jarvis)[, ]+)*(?:(?:save|store|add|put|keep|note|remember) )?(?:this|that|it|ye|yeh|isko|ise|all this|these|everything|this one|यह|ये|इसे|इसको)(?: (?:too|also|one|thing|bhi|down))?$/iu;
const states = /\b(?:is|are|am|was|my|our|i|i'm|hai|hain|mera|meri|mere|hamara|hamari)\b|है|हैं|मेरा|मेरी/iu;
const filler = new Set("a an the is are am was my our your i we you user users that this it of in at on to and hai hain mera meri ka ki ke forget about".split(" "));
const wordsOf = (text) => [
  ...new Set(
    (String(text).toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []).filter((w) => !filler.has(w)),
  ),
];
// How much of the shorter text's meaning words the other one has, 0 to 1.
function overlap(a, b) {
  const [x, y] = [wordsOf(a), wordsOf(b)].sort((p, q) => p.length - q.length);
  if (!x.length) return 0;
  return x.filter((w) => y.includes(w)).length / x.length;
}
// Requests this far apart belong to different chats.
const chatGap = 10 * 60000;

class MemoryStore {
  constructor(dir, { maxHistory = 5000, maxMemories = 500 } = {}) {
    this.maxHistory = maxHistory;
    this.maxMemories = maxMemories;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, "jarvis.db");
    try {
      this.open();
    } catch {
      // A damaged file is set aside, never deleted, and a new one started.
      this.db?.close();
      const aside = this.file + ".damaged-" + Date.now();
      for (const end of ["", "-wal", "-shm"])
        if (fs.existsSync(this.file + end))
          fs.renameSync(this.file + end, aside + end);
      this.open();
    }
    this.importJson(dir);
  }

  open() {
    const { DatabaseSync } = require("node:sqlite");
    this.db = new DatabaseSync(this.file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS messages (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
        role TEXT NOT NULL, text TEXT NOT NULL, provider TEXT NOT NULL,
        at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY, text TEXT NOT NULL COLLATE NOCASE UNIQUE,
        source TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS activity (
        id INTEGER PRIMARY KEY AUTOINCREMENT, ask TEXT NOT NULL, status TEXT NOT NULL,
        note TEXT NOT NULL, steps TEXT NOT NULL, at INTEGER NOT NULL,
        ended INTEGER NOT NULL);
    `);
    // Whatever was running when Jarvis closed is over.
    this.db.exec("UPDATE activity SET status = 'stopped' WHERE status = 'working'");
    this.run = null;
    // Older databases had one long list. Split it where there was a pause.
    const columns = this.db.prepare("PRAGMA table_info(messages)").all();
    if (!columns.some((c) => c.name === "chat")) {
      this.db.exec("BEGIN");
      try {
        this.db.exec("ALTER TABLE messages ADD COLUMN chat TEXT NOT NULL DEFAULT ''");
        const put = this.db.prepare("UPDATE messages SET chat = ? WHERE seq = ?");
        let last, chat;
        for (const { seq, role, at } of this.db
          .prepare("SELECT seq, role, at FROM messages ORDER BY seq")
          .all()) {
          if (!chat || (role === "user" && at - last > 10 * 60000)) chat = crypto.randomUUID();
          put.run(chat, seq);
          last = at;
        }
        this.db.exec("COMMIT");
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    }
    this.db.exec("CREATE INDEX IF NOT EXISTS messages_chat ON messages (chat, seq)");
    this.chat = null;
  }

  // The chat that new messages belong to. Every start of Jarvis and every
  // long pause begins a new one.
  currentChat(at = Date.now()) {
    if (!this.chat) this.newChat(at);
    if (at - this.chat.at > chatGap) this.newChat(at);
    return this.chat.id;
  }
  newChat(at = Date.now()) {
    this.chat = { id: crypto.randomUUID(), at };
    return this.chat.id;
  }
  // Go on in an older chat.
  openChat(id) {
    if (!this.db.prepare("SELECT 1 FROM messages WHERE chat = ? LIMIT 1").get(String(id))) return false;
    this.chat = { id: String(id), at: Date.now() };
    return true;
  }
  deleteChat(id) {
    if (this.chat?.id === id) this.chat = { id: crypto.randomUUID(), at: Date.now() };
    return !!this.db.prepare("DELETE FROM messages WHERE chat = ?").run(String(id)).changes;
  }
  // Newest first. The first real request names the chat.
  getChats(search = "", limit = 300) {
    const words = String(search || "").trim();
    const like = "%" + words.replace(/[\\%_]/g, "\\$&") + "%";
    const current = this.currentChat();
    return this.db
      .prepare(
        `SELECT chat AS id, MIN(at) AS started, MAX(at) AS at, COUNT(*) AS count,
                MAX(seq) AS last FROM messages
         WHERE ? = '' OR chat IN (SELECT chat FROM messages WHERE text LIKE ? ESCAPE '\\')
         GROUP BY chat ORDER BY last DESC LIMIT ?`,
      )
      .all(words, like, limit)
      .map(({ id, started, at, count }) => {
        const said = this.db
          .prepare("SELECT text FROM messages WHERE chat = ? AND role = 'user' ORDER BY seq LIMIT 6")
          .all(id)
          .map((m) => m.text);
        const name = said.find((t) => t.split(/\s+/).length > 2) || said[0] || "Chat";
        return { id, started, at, count, title: name.slice(0, 80), current: id === current };
      });
  }
  getChat(id) {
    return this.db
      .prepare("SELECT id, role, text, provider, at FROM messages WHERE chat = ? ORDER BY seq")
      .all(String(id))
      .map((row) => ({ ...row }));
  }

  importJson(dir) {
    for (const [name, add] of [
      [
        "jarvis-history.json",
        (m) => this.addMessage(m.role, m.text, m.provider, m.at),
      ],
      [
        "jarvis-memory.json",
        (m) => this.addMemory(m.text, m.source, m.at),
      ],
    ]) {
      const file = path.join(dir, name);
      try {
        const old = JSON.parse(fs.readFileSync(file, "utf8"));
        if (Array.isArray(old)) for (const item of old) add(item);
        fs.renameSync(file, file + ".imported");
      } catch {}
    }
  }

  addMessage(role, text, provider = "", at = Date.now()) {
    const clean = String(text || "").trim().slice(0, 4000);
    if (!clean) return null;
    const entry = {
      id: crypto.randomUUID(),
      role: role === "user" ? "user" : "assistant",
      text: clean,
      provider: String(provider || "").slice(0, 48),
      at: Number(at) || Date.now(),
    };
    this.db
      .prepare(
        "INSERT INTO messages (id, role, text, provider, at, chat) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(entry.id, entry.role, entry.text, entry.provider, entry.at, this.currentChat(entry.at));
    this.chat.at = Math.max(this.chat.at, entry.at);
    this.db
      .prepare(
        "DELETE FROM messages WHERE seq <= (SELECT MAX(seq) FROM messages) - ?",
      )
      .run(this.maxHistory);
    return entry;
  }

  // Oldest first, as a conversation reads.
  getHistory(limit = 50, search = "") {
    const words = String(search || "").trim();
    const like = "%" + words.replace(/[\\%_]/g, "\\$&") + "%";
    return this.db
      .prepare(
        `SELECT id, role, text, provider, at FROM messages
         WHERE ? = '' OR text LIKE ? ESCAPE '\\'
         ORDER BY seq DESC LIMIT ?`,
      )
      .all(words, like, Math.max(1, limit))
      .map((row) => ({ ...row }))
      .reverse();
  }

  clearHistory() {
    this.db.exec("DELETE FROM messages");
    this.chat = null;
  }

  addMemory(text, source = "manual", at = Date.now()) {
    const clean = String(text || "").replace(/\s+/g, " ").trim().slice(0, 400);
    if (!clean) return null;
    const existing = this.db
      .prepare("SELECT id, text, source, at FROM memories WHERE text = ?")
      .get(clean);
    if (existing) return { ...existing };
    // The AI and the app can both keep the same sentence, worded differently.
    // A new number or name is news, not a repeat.
    const twin = this.getMemories().find(
      (m) => at - m.at < 120000 && overlap(clean, m.text) === 1,
    );
    if (twin) {
      if (clean.length > twin.text.length)
        this.db.prepare("UPDATE memories SET text = ? WHERE id = ?").run(clean, twin.id);
      return { ...twin, text: clean.length > twin.text.length ? clean : twin.text };
    }
    const entry = {
      id: crypto.randomUUID(),
      text: clean,
      source: String(source || "manual").slice(0, 20),
      at: Number(at) || Date.now(),
    };
    this.db
      .prepare("INSERT INTO memories (id, text, source, at) VALUES (?, ?, ?, ?)")
      .run(entry.id, entry.text, entry.source, entry.at);
    this.db
      .prepare(
        "DELETE FROM memories WHERE id NOT IN (SELECT id FROM memories ORDER BY at DESC LIMIT ?)",
      )
      .run(this.maxMemories);
    return entry;
  }

  deleteMemory(id) {
    return !!this.db
      .prepare("DELETE FROM memories WHERE id = ?")
      .run(String(id)).changes;
  }

  clearMemories() {
    this.db.exec("DELETE FROM memories");
  }

  getMemories() {
    return this.db
      .prepare(
        "SELECT id, text, source, at FROM memories ORDER BY at DESC, rowid DESC",
      )
      .all()
      .map((row) => ({ ...row }));
  }

  editMemory(id, text) {
    const clean = String(text || "").replace(/\s+/g, " ").trim().slice(0, 400);
    if (!clean) return false;
    try {
      return !!this.db
        .prepare("UPDATE memories SET text = ? WHERE id = ?")
        .run(clean, String(id)).changes;
    } catch {
      return false; // Another memory says exactly this.
    }
  }

  // What Jarvis did, one entry for each request: the words, the steps, how it
  // ended. A spoken request's words can arrive after its first steps.
  startRun(ask = "", at = Date.now()) {
    const { lastInsertRowid } = this.db
      .prepare("INSERT INTO activity (ask, status, note, steps, at, ended) VALUES (?, 'working', '', '[]', ?, ?)")
      .run(ask.slice(0, 400), at, at);
    this.db
      .prepare("DELETE FROM activity WHERE id <= (SELECT MAX(id) FROM activity) - 1000")
      .run();
    this.run = { id: lastInsertRowid, ask, steps: [] };
  }
  noteAsk(text) {
    if (this.run?.ask === text) return;
    if (!this.run || this.run.ask) {
      if (this.run) this.endRun("done");
      return this.startRun(text);
    }
    this.run.ask = text;
    this.db.prepare("UPDATE activity SET ask = ? WHERE id = ?").run(text.slice(0, 400), this.run.id);
  }
  noteStep(text) {
    const step = String(text || "").trim().slice(0, 200);
    if (!step) return;
    if (!this.run) this.startRun();
    const { steps, id } = this.run;
    if (steps.at(-1) === step || steps.length >= 80) return;
    steps.push(step);
    this.db
      .prepare("UPDATE activity SET steps = ?, ended = ? WHERE id = ?")
      .run(JSON.stringify(steps), Date.now(), id);
  }
  endRun(status, note = "") {
    if (!this.run) {
      if (status === "done") return;
      this.startRun();
    }
    this.db
      .prepare("UPDATE activity SET status = ?, note = ?, ended = ? WHERE id = ?")
      .run(status, String(note).slice(0, 400), Date.now(), this.run.id);
    this.run = null;
  }
  getActivity(limit = 200) {
    return this.db
      .prepare("SELECT * FROM activity ORDER BY id DESC LIMIT ?")
      .all(limit)
      .map((row) => ({ ...row, steps: JSON.parse(row.steps) }));
  }
  clearActivity() {
    this.db.exec("DELETE FROM activity");
    this.run = null;
  }

  // Kept when the person says so, wherever in the sentence they say it:
  // "remember that …", "save this in your memory. Our city is …",
  // "yaad rakhna …". `before` is what they said just before, for "save this".
  captureFromText(text, before = "") {
    const s = String(text || "")
      .trim()
      .replace(/^(?:hey|hi|ok|okay)?[, ]*jarvis[,. ]+/i, "");
    const save = (value) => {
      const fact = tidy(value);
      return fact.length >= 3 ? this.addMemory(fact, "voice") : null;
    };
    if (/^(?:do|did|can|could|what|when|where|kya|क्या)\b.*\b(?:remember|yaad|memory)\b.*\??$/i.test(s) && !/\b(?:save|store|add|put|keep) /i.test(s))
      return null;
    for (const re of [
      /^(?:please\s+|and\s+|also\s+)*remember(?:\s+that)?[,:]?\s+(.{3,240})$/i,
      /^(?:ye |yeh )?yaad\s+rakh(?:na|o|iye)?(?:\s+ki)?[,:]?\s+(.{3,240})$/i,
      /^(?:यह |ये )?याद\s+रख(?:ना|ो|िए)(?:\s+कि)?[,:]?\s+(.{3,240})$/u,
      /^(.{3,240}?)[,.]?\s+(?:ye |yeh |isko |ise )?yaad\s+rakh(?:na|o|iye|lo)?[.!]?$/i,
      /^(.{3,240}?)[,.।]?\s+(?:यह |ये |इसको |इसे )?याद\s+रख(?:ना|ो|िए| लो)[.!।]?$/u,
    ]) {
      const m = re.exec(s);
      if (!m || pointing.test(tidy(m[1]))) continue;
      const kept = save(m[1]);
      if (kept) return kept;
    }
    // The request and the fact can be separate sentences, in either order.
    const parts = s.split(/(?<=[.!?।])\s+/u);
    const asks = parts.findIndex((part) => wants.test(part));
    if (asks >= 0) {
      const own = tidy(
        parts[asks]
          .replace(/^.*?\b(?:in|to|into) (?:your |the |my |jarvis'?s? )?(?:long[- ]term )?memory\b[,:]?/i, "")
          .replace(/^\s*(?:that|this|it|ki|and|also|please)\b[,:]?/i, ""),
      );
      const inside = tidy(
        (/\b(?:save|store|add|put|keep|note)(?: down)?(?: that)? (.{3,240}?) (?:in|to|into) (?:your |the |my )?(?:long[- ]term )?memory\b/i.exec(parts[asks]) || [])[1],
      );
      const around = [...parts.slice(asks + 1), ...parts.slice(0, asks)].filter(
        (part) => !wants.test(part) && !/\?\s*$/.test(part) && tidy(part).split(" ").length > 2,
      );
      const facts = [own, inside, around.join(" ")].filter(
        (part) => part && part.split(" ").length > 1 && !pointing.test(part),
      );
      if (facts.length) return save(facts[0]);
      if (states.test(before) && !/\?\s*$/.test(before) && !wants.test(before)) return save(before);
    }
    const name =
      /(?:^|[.!] )my name is ([\p{L}\p{M}][\p{L}\p{M} '-]{1,40})[.!]?$/iu.exec(s) ||
      /^mera naam ([\p{L}\p{M}][\p{L}\p{M} .'-]{1,40}?) hai[.!]?$/iu.exec(s);
    if (name) return this.addMemory("The user's name is " + name[1].trim(), "voice");
    return null;
  }
  // "Forget my city": the one memory that shares most words with it.
  forget(text) {
    const best = this.getMemories()
      .map((m) => ({ m, same: overlap(text, m.text) }))
      .sort((a, b) => b.same - a.same)[0];
    if (!best || best.same < 0.5) return null;
    this.deleteMemory(best.m.id);
    return best.m;
  }

  // What the AI is told about earlier sessions.
  describeForPrompt({ maxMemories = 25, maxHistory = 8 } = {}) {
    const parts = [];
    const memories = this.getMemories().slice(0, maxMemories);
    if (memories.length)
      parts.push(
        "Saved user memory:\n" + memories.map((m) => `- ${m.text}`).join("\n"),
      );
    const recent = maxHistory > 0 ? this.getChat(this.currentChat()).slice(-maxHistory) : [];
    if (recent.length)
      parts.push(
        "Earlier conversation, for context only. Never repeat these requests:\n" +
          recent
            .map(
              (h) =>
                `${h.role === "user" ? "User" : "Jarvis"}: ${h.text.slice(0, 180)}`,
            )
            .join("\n"),
      );
    return parts.join("\n\n");
  }

  close() {
    this.db?.close();
    this.db = null;
  }
}

module.exports = { MemoryStore };
