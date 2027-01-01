const $ = (id) => document.getElementById(id),
  all = (q) => document.querySelectorAll(q);
const icons = {
  home: "M3 10 12 3 21 10V21H15V14H9V21H3Z",
  mic: "M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0ZM5 10a7 7 0 0 0 14 0M12 17v4",
  link: "M9 14l6-6M7 10l-2 2a5 5 0 0 0 7 7l2-2M10 7l2-2a5 5 0 0 1 7 7l-2 2",
  clock: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l4 2",
  key: "M7 14a4 4 0 1 1 3.7-5.5L21 8v3h-2v2h-2v-2h-5.3A4 4 0 0 1 7 14Z",
  grid: "M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4ZM14 14h6v6h-6Z",
  message: "M4 5h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4V7a2 2 0 0 1 2-2Z",
  float: "M2 5h20v14H2ZM11 11h8v5h-8Z",
  settings:
    "M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  arrow: "M12 20V4M5 11l7-7 7 7",
  sound: "M4 9v6h4l5 4V5L8 9ZM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12",
  sun: "M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4",
  wifi: "M3 9.5a13 13 0 0 1 18 0M6.3 13a8.2 8.2 0 0 1 11.4 0M9.4 16.3a3.8 3.8 0 0 1 5.2 0M12 19.5v.1",
  bluetooth: "M7 7.5 17 16.5 12 21V3l5 4.5L7 16.5",
  moon: "M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z",
  camera: "M4 8h3.5L9 5.5h6L16.5 8H20v11H4ZM8.8 13.2a3.2 3.2 0 1 0 6.4 0 3.2 3.2 0 1 0-6.4 0",
  lock: "M6 11h12v9H6ZM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
};
for (const i of all("[data-icon]"))
  i.innerHTML =
    '<svg viewBox="0 0 24 24"><path d="' + icons[i.dataset.icon] + '"/></svg>';
for (let i = 0; i < 5; i++) $("wave").append(document.createElement("b"));
let current = {},
  toastTimer,
  lab = false,
  dictating = false;
// Settings and History each have a few pages of their own.
function tab(id) {
  const group = document.querySelector(`#subtabs [data-tab="${id}"]`)?.dataset
    .group;
  const first = document.querySelector(`#subtabs [data-group="${group}"]`);
  for (const s of all("section")) s.hidden = s.id !== id;
  for (const b of all("nav button"))
    b.classList.toggle("selected", b.dataset.tab === (first?.dataset.tab || id));
  $("group").hidden = !group;
  $("groupTitle").textContent = group || "";
  for (const b of all("#subtabs button")) {
    b.hidden = b.dataset.group !== group;
    b.classList.toggle("selected", b.dataset.tab === id);
  }
  if (id === "home") loadPc();
  if (id === "models") loadApiTab();
  if (id === "memory") loadMemory();
  if (id === "history") loadActivity();
  if (id === "chatHistory") loadChats();
  document.body.classList.toggle("chatting", id === "chatHistory");
  if (id === "tools") loadTools();
}
// This PC: sound, brightness, switches and how it is doing.
let pc = null,
  pcAt = 0,
  reading = false;
async function loadPc(fresh = false) {
  if (reading || current.windows === false) return;
  if (!fresh && Date.now() - pcAt < 5000) return;
  reading = true;
  try {
    pc = (await pilot.send("pc")) || pc;
    pcAt = Date.now();
    paintPc();
  } finally {
    reading = false;
  }
}
const switchState = {
  wifi: () => [pc.wifi, "wifi_off", "wifi_on"],
  bluetooth: () => [pc.bluetooth, "bluetooth_off", "bluetooth_on"],
  sound: () => [pc.muted === null ? null : !pc.muted, "mute", "unmute"],
  mic: () => [pc.micMuted === null ? null : !pc.micMuted, "mic_mute", "mic_unmute"],
  dark: () => [pc.dark, "light_mode", "dark_mode"],
};
function paintPc() {
  if (!pc) return ($("stats").textContent = "This PC could not be read.");
  for (const id of ["volume", "brightness"]) {
    const bar = $(id);
    bar.disabled = pc[id] === null;
    if (bar.matches(":active")) continue;
    bar.value = pc[id] ?? 0;
    level(id);
  }
  $("brightnessRow").hidden = pc.brightness === null;
  for (const b of all("[data-switch]")) {
    const [on] = switchState[b.dataset.switch]();
    b.hidden = on === null;
    b.disabled = false;
    b.setAttribute("aria-pressed", String(!!on));
  }
  const stats = [
    ["Battery", pc.battery, `${pc.battery}%${pc.charging ? " · charging" : ""}`, pc.battery < 20 && !pc.charging],
    ["Processor", pc.cpu, pc.cpu + "%", pc.cpu > 90],
    ["Memory", pc.memory, pc.memory + "% used", pc.memory > 90],
    ["Disk", pc.diskFree, pc.diskFree + " GB free", pc.diskFree / pc.diskTotal < 0.05],
  ].filter(([, value]) => value !== null);
  $("stats").replaceChildren(
    ...stats.map(([name, , text, low]) => {
      const box = document.createElement("div"),
        label = document.createElement("span"),
        value = document.createElement("b");
      label.textContent = name;
      value.textContent = text;
      box.classList.toggle("low", low);
      box.append(label, value);
      return box;
    }),
  );
}
function level(id) {
  $(id + "Text").textContent = $(id).value + "%";
  $(id).style.setProperty("--at", $(id).value + "%");
}
for (const id of ["volume", "brightness"]) {
  $(id).oninput = () => level(id);
  $(id).onchange = async () => {
    await action("system", id + " " + $(id).value);
    loadPc(true);
  };
}
for (const b of all("[data-switch]"))
  b.onclick = async () => {
    if (!pc) return;
    const [on, off, back] = switchState[b.dataset.switch]();
    b.disabled = true;
    await action("system", on ? off : back);
    await loadPc(true);
    b.disabled = false;
  };
for (const b of all("[data-system]"))
  b.onclick = () => action("system", b.dataset.system);
for (const b of all("[data-run]"))
  b.onclick = () => action("send", b.dataset.run);
window.addEventListener("focus", () => $("home").hidden || loadPc());
setInterval(() => {
  if (!$("home").hidden && document.hasFocus()) loadPc();
}, 30000);
function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function fmtTime(ts) {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}
function rowOf(title, note, label, click) {
  const row = document.createElement("div"),
    text = document.createElement("div"),
    meta = document.createElement("div"),
    body = document.createElement("div"),
    button = document.createElement("button");
  row.className = "dataRow";
  meta.className = "meta";
  body.className = "body";
  meta.textContent = note;
  body.textContent = title;
  button.textContent = label;
  button.onclick = click;
  text.append(body, meta);
  row.append(text, button);
  return row;
}
function noteRow(text) {
  const row = document.createElement("div");
  row.className = "dataRow";
  row.textContent = text;
  return row;
}
async function loadProjects(fresh = false) {
  const list = (await pilot.send("projects", fresh)) || [];
  $("projectList").replaceChildren(
    ...(list.length
      ? list.map((p) =>
          rowOf(p.name, fmtTime(p.at) + " · " + p.dir, "Open", () =>
            action("openProject", p.dir),
          ),
        )
      : [noteRow("No projects found in your usual folders.")]),
  );
}
let githubAt = 0;
async function loadGithub(fresh = false) {
  if (!fresh && Date.now() - githubAt < 120000) return;
  $("githubList").replaceChildren(noteRow("Loading…"));
  const data = (await pilot.send("github")) || {};
  if (data.error) {
    githubAt = 0;
    $("githubList").replaceChildren(noteRow(data.error));
    return;
  }
  githubAt = Date.now();
  const open = (url) => () => action("openUrl", url);
  $("githubList").replaceChildren(
    ...data.notes.map((n) =>
      rowOf(n.name, "Notification · " + n.repo, "Open", open(n.url)),
    ),
    ...data.prs.map((p) =>
      rowOf(p.name, "Your open pull request", "Open", open(p.url)),
    ),
    ...data.repos.map((r) =>
      rowOf(
        r.name,
        (r.private ? "Private" : "Public") +
          " · pushed " +
          fmtTime(Date.parse(r.at)),
        "Open",
        open(r.url),
      ),
    ),
  );
  if (!$("githubList").children.length)
    $("githubList").append(noteRow("No repositories yet."));
}
function loadTools() {
  for (const load of [loadProjects, loadGithub])
    load().catch(() => toast("Could not load this list. Press Refresh."));
}
$("refreshProjects").onclick = () => loadProjects(true);
$("refreshGithub").onclick = () => loadGithub(true);
$("mailForm").onsubmit = async (e) => {
  e.preventDefault();
  await action("compose", {
    to: $("mailTo").value,
    subject: $("mailSubject").value,
    body: $("mailBody").value,
  });
};
$("webForm").onsubmit = (e) => {
  e.preventDefault();
  action("openUrl", $("webText").value);
};
$("youtubeSearch").onclick = () => {
  const text = $("webText").value.trim();
  action(
    "openUrl",
    text
      ? "https://www.youtube.com/results?search_query=" +
          encodeURIComponent(text)
      : "https://www.youtube.com/",
  );
};
for (const b of all("[data-url]"))
  b.onclick = () => action("openUrl", b.dataset.url);
$("openStudio").onclick = () => action("openVoiceStudio");
$("testVoice").onclick = () => action("testVoice");
pilot.tab((id) => tab(id));
// The last few requests, one click away from running again.
let recentShown = "";
function paintRecent(list) {
  if (!list?.length || list.join("\n") === recentShown) return;
  recentShown = list.join("\n");
  $("examples").replaceChildren(
    ...list.map((text) => {
      const b = document.createElement("button");
      b.textContent = text;
      b.title = "Use this again";
      b.onclick = () => {
        $("prompt").value = text;
        $("prompt").focus();
      };
      return b;
    }),
  );
}
const studioText = {
  ready: "Ready. Replies use your Jarvis voice.",
  starting: "VoiceStudio is starting. The voice model can take a minute.",
  "no-voice":
    "VoiceStudio is running, but it has no voice named “Jarvis”. Create or clone one there with that name.",
  setup:
    "VoiceStudio is installed but was never set up. Open it, finish its setup, then create a voice named “Jarvis”. Until then Jarvis uses its built-in voice.",
  stopped: "VoiceStudio is closed. Open it to use your Jarvis voice.",
  missing: "VoiceStudio is not installed. Jarvis uses its built-in voice.",
};
async function loadApiTab() {
  const data = await pilot.send("getApiData");
  if (!data || typeof data !== "object") return;
  const providers = data.providers || [];
  const combo = data.combo || [];
  for (let i = 0; i < 3; i++) {
    const sel = $("combo" + i);
    if (!sel) continue;
    sel.innerHTML =
      (i > 0 ? '<option value="">None</option>' : "") +
      providers
        .map(
          (p) =>
            `<option value="${escapeHtml(p.id)}" ${combo[i] === p.id ? "selected" : ""}>${escapeHtml(p.name)}${p.configured ? " ✓" : ""}</option>`,
        )
        .join("");
  }
  const activeCount = combo.filter(Boolean).length;
  $("apiComboStatus").textContent =
    activeCount > 1
      ? `${activeCount - 1} backup${activeCount > 2 ? "s" : ""} ready.`
      : "No backup yet.";
  $("apiList").innerHTML = providers
    .toSorted((a, b) => b.configured - a.configured)
    .map(
      (p) => `<div class="dataRow">
        <div>
          <div class="meta">${escapeHtml(p.name)} · ${escapeHtml(p.id)}</div>
          <div class="body">${escapeHtml(p.model || "Default model")}</div>
        </div>
        <span class="${p.configured ? "badgeOk" : "badgeOff"}">${p.configured ? "Key saved" : "Not configured"}</span>
      </div>`,
    )
    .join("");
}
let editing = "";
async function loadMemory() {
  if (editing) return;
  const data = await pilot.send("getChatData");
  if (!data || typeof data !== "object" || editing) return;
  const all = data.memory || [];
  const words = $("memSearch").value.trim().toLowerCase();
  const mems = all.filter((m) => m.text.toLowerCase().includes(words));
  $("memCount").textContent = all.length === 1 ? "1 memory" : all.length + " memories";
  document.querySelector("#memory .listBar").hidden = !all.length;
  $("memSearch").hidden = all.length < 4 && !words;
  $("clearMemory").hidden = all.length < 2;
  const rows = [];
  for (const m of mems) {
    const row = make("div", "memRow"),
      words = make("div", "memText"),
      edit = make("button", "", "Edit"),
      forget = make("button", "", "Forget");
    words.append(
      make("p", "", m.text),
      make("small", "", (m.source === "voice" ? "You told Jarvis" : "You added this") + " · " + fmtTime(m.at)),
    );
    edit.type = forget.type = "button";
    edit.setAttribute("aria-label", "Edit: " + m.text);
    forget.setAttribute("aria-label", "Forget: " + m.text);
    edit.onclick = () => editMemory(row, m);
    forget.onclick = async () => {
      await pilot.send("deleteMemory", m.id);
      loadMemory();
    };
    row.append(words, edit, forget);
    rows.push(row);
  }
  if (!all.length) {
    const none = make("div", "emptyList");
    none.append(make("p", "", "Nothing saved yet. For example:"));
    for (const text of ["My name is ", "I live in ", "I prefer replies in "]) {
      const b = make("button", "", text + "…");
      b.type = "button";
      b.onclick = () => {
        $("memInput").value = text;
        $("memInput").focus();
      };
      none.append(b);
    }
    rows.push(none);
  } else if (!mems.length) rows.push(make("p", "quiet", "No memory has these words."));
  $("memList").replaceChildren(...rows);
}
function editMemory(row, m) {
  editing = m.id;
  const form = make("form", "memEdit"),
    input = make("input", ""),
    save = make("button", "primary", "Save"),
    cancel = make("button", "", "Cancel");
  input.value = m.text;
  input.maxLength = 400;
  input.setAttribute("aria-label", "Memory");
  cancel.type = "button";
  const close = () => {
    editing = "";
    loadMemory();
  };
  cancel.onclick = close;
  input.onkeydown = (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    close();
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (input.value.trim()) await pilot.send("editMemory", { id: m.id, text: input.value });
    close();
  };
  form.append(input, save, cancel);
  row.replaceChildren(form);
  input.focus();
}
// Activity: one entry for each request, with its steps.
const outcome = { done: "Done", problem: "Problem", stopped: "Stopped", working: "Working" };
const openRuns = new Set();
let actShow = "all",
  actShown = "";
async function loadActivity() {
  const runs = await pilot.send("activity");
  if (!Array.isArray(runs)) return;
  const words = $("actSearch").value.trim().toLowerCase();
  const shown = JSON.stringify([runs, words, actShow]);
  if (shown === actShown) return;
  actShown = shown;
  const list = runs.filter(
    (r) =>
      (actShow === "all" || (actShow === "done" ? r.status === "done" : ["problem", "stopped"].includes(r.status))) &&
      [r.ask, r.note, ...r.steps].join(" ").toLowerCase().includes(words),
  );
  const rows = [];
  let day;
  for (const r of list) {
    if (dayName(r.at) !== day) rows.push(make("h4", "", (day = dayName(r.at))));
    const row = make("details", "run " + r.status),
      head = make("summary", "");
    row.open = openRuns.has(r.id);
    row.ontoggle = () => (row.open ? openRuns.add(r.id) : openRuns.delete(r.id));
    const took = Math.round((r.ended - r.at) / 1000);
    head.append(
      make("span", "runAsk", r.ask || r.steps[0] || r.note || "Voice request"),
      make("span", "runState", outcome[r.status] || ""),
      make("time", "", fmtTime(r.at)),
    );
    row.append(head);
    if (r.steps.length) {
      const steps = make("ol", "");
      for (const step of r.steps) steps.append(make("li", "", step));
      row.append(steps);
    }
    if (r.note) row.append(make("p", "", r.note));
    row.append(
      make(
        "small",
        "",
        (r.steps.length === 1 ? "1 step" : (r.steps.length || "No") + " steps") + (took > 0 ? " · " + took + " s" : ""),
      ),
    );
    rows.push(row);
  }
  if (!rows.length)
    rows.push(make("p", "quiet", runs.length ? "Nothing matches." : "Nothing yet. Ask Jarvis to do something and it shows up here."));
  $("feed").replaceChildren(...rows);
  $("clear").hidden = !runs.length;
}
// Chats: a list on the left, the opened one on the right.
let openedChat = null,
  chatsAsked = 0,
  chatShown = "",
  liveChat = null,
  heardNow = "";
function dayName(at) {
  const day = (t) => new Date(t).setHours(0, 0, 0, 0);
  const ago = Math.round((day(Date.now()) - day(at)) / 86400000);
  return ago <= 0 ? "Today" : ago === 1 ? "Yesterday" : ago < 7 ? "Last 7 days" : ago < 30 ? "Last 30 days" : "Older";
}
const make = (name, className, text = "") => {
  const e = document.createElement(name);
  e.className = className;
  e.textContent = text;
  return e;
};
async function loadChats() {
  const asked = ++chatsAsked;
  const search = $("chatSearch").value.trim();
  const chats = await pilot.send("chats", search);
  if (asked !== chatsAsked || !Array.isArray(chats)) return;
  // "new" is the live chat while nothing has been said in it yet. Whoever is
  // looking at the live chat moves on with it.
  const live = chats.find((c) => c.current)?.id || (search ? liveChat : "new");
  if (openedChat === null || openedChat === liveChat || (openedChat === "new" && !search)) openedChat = live;
  liveChat = live;
  if (openedChat !== "new" && !chats.some((c) => c.id === openedChat))
    openedChat = chats[0]?.id || "new";
  const rows = [];
  let day;
  if (live === "new" && !search) {
    const row = make("button", "chatRow live" + (openedChat === "new" ? " selected" : ""));
    row.type = "button";
    row.append(make("span", "chatName", "New live chat"), make("small", "", "Live now"));
    row.onclick = () => {
      openedChat = "new";
      loadChats();
    };
    rows.push(row);
  }
  for (const c of chats) {
    if (dayName(c.at) !== day) rows.push(make("h4", "", (day = dayName(c.at))));
    const row = make("button", "chatRow" + (c.current ? " live" : "") + (c.id === openedChat ? " selected" : ""));
    row.type = "button";
    row.title = c.title;
    if (c.id === openedChat) row.setAttribute("aria-current", "true");
    row.append(make("span", "chatName", c.title), make("small", "", (c.current ? "Live now · " : "") + fmtTime(c.at)));
    row.onclick = () => {
      openedChat = c.id;
      loadChats();
    };
    rows.push(row);
  }
  if (!rows.length) rows.push(make("p", "quiet", search ? "No chat has these words." : "No chats yet."));
  $("chatList").replaceChildren(...rows);
  $("clearChatHistory").hidden = !chats.length || !!search;
  $("newChat").disabled = live === "new" && openedChat === "new";
  const chat = chats.find((c) => c.id === openedChat);
  $("chatTitle").textContent = chat?.title || "New live chat";
  $("deleteChat").hidden = !chat;
  const messages = chat ? await pilot.send("chat", chat.id) : [];
  if (asked !== chatsAsked || !Array.isArray(messages)) return;
  // What is being said right now, before it is part of the chat.
  const said = openedChat === live && heardNow !== messages.findLast((m) => m.role === "user")?.text ? heardNow : "";
  const working = openedChat === live && current.active;
  const shown = [openedChat, messages.length, said, working].join(":");
  if (shown === chatShown) return;
  chatShown = shown;
  $("chatLog").replaceChildren(
    ...(messages.length || said
      ? messages.map((m) => {
          const row = make("div", "bubble " + (m.role === "user" ? "you" : "jarvis"));
          row.append(make("p", "", m.text), make("small", "", fmtTime(m.at)));
          return row;
        })
      : [make("p", "quiet", "Write below or use the microphone. This chat fills in as you talk.")]),
    ...(said ? [make("div", "bubble you now")] : []),
    ...(working ? [make("p", "quiet", "Jarvis is working…")] : []),
  );
  if (said) $("chatLog").querySelector(".now").append(make("p", "", said));
  $("chatLog").scrollTop = $("chatLog").scrollHeight;
}
$("newChat").onclick = async () => {
  heardNow = "";
  openedChat = "new";
  $("chatSearch").value = "";
  await pilot.send("newChat");
  await loadChats();
  $("chatPrompt").focus();
};
$("deleteChat").onclick = async () => {
  if (openedChat === "new" || !confirm("Delete this chat? This cannot be undone.")) return;
  await pilot.send("deleteChat", openedChat);
  openedChat = null;
  loadChats();
};
// A message in an older chat goes on there.
$("chatForm").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("chatPrompt").value;
  if (!text.trim()) return;
  if (openedChat !== "new") await pilot.send("openChat", openedChat);
  if ((await action("send", text)) && $("chatPrompt").value === text) $("chatPrompt").value = "";
  loadChats();
};
setInterval(() => {
  if (document.hidden) return;
  if (!$("chatHistory").hidden) loadChats();
  if (!$("history").hidden) loadActivity();
  if (!$("memory").hidden) loadMemory();
}, 2500);
if ($("saveCombo")) {
  $("saveCombo").onclick = async () => {
    const combo = [$("combo0").value, $("combo1").value, $("combo2").value].filter(Boolean);
    const result = await pilot.send("saveCombo", combo);
    toast(typeof result === "string" ? result : "Saved");
    loadApiTab();
    action("state");
  };
}
if ($("memForm")) {
  $("memForm").onsubmit = async (e) => {
    e.preventDefault();
    const val = $("memInput").value.trim();
    if (!val) return;
    $("memInput").value = "";
    await pilot.send("addMemory", val);
    loadMemory();
  };
}
if ($("clearMemory")) {
  $("clearMemory").onclick = async () => {
    if (!confirm("Forget everything Jarvis remembers? This cannot be undone.")) return;
    await pilot.send("clearMemory");
    loadMemory();
  };
}
if ($("clearChatHistory")) {
  $("clearChatHistory").onclick = async () => {
    if (!confirm("Delete all chats? This cannot be undone.")) return;
    await pilot.send("clearChatHistory");
    openedChat = null;
    loadChats();
  };
}
function toast(msg) {
  $("toast").hidden = false;
  $("toast").textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 4500);
}
function paintUpdate(d) {
  const { phase, version, percent } = d.update || {};
  const button = $("upgrade");
  const labels = {
    checking: "Checking…",
    available: "Install & restart",
    downloading: "Downloading " + percent + "%",
    installing: "Restarting…",
    waiting: "Restart to update",
    manual: "View release ↗",
    retry: "Retry install",
    offline: "Retry check",
  };
  const label = labels[phase] || "Check for updates";
  const downloading = phase === "downloading";
  const box = $("updates");
  box.dataset.phase = phase || "idle";
  button.setAttribute("aria-label", label);
  button.disabled = ["checking", "downloading", "installing"].includes(phase);
  button.classList.toggle("new", !!version && !button.disabled);
  const titles = {
    current: "Up to date",
    offline: "Could not connect",
    retry: "Update failed",
    waiting: "Ready to restart",
    available: "Update available",
    manual: "Manual update",
    checking: "Checking for updates…",
    installing: "Restarting Jarvis…",
    downloading: "Downloading update",
  };
  const hints = {
    available: "Click to install and restart Jarvis.",
    current: "Click to check again.",
    waiting: "End your session, then click to restart.",
    downloading:
      "Jarvis will restart after the download unless a session is active.",
    offline: "Check your connection and click to retry.",
    retry: "Click to retry the installation.",
    manual: "Click to open the release page.",
  };
  $("release").textContent = titles[phase] || label;
  $("updatePercent").textContent = downloading ? percent + "%" : "";
  $("updateBar").hidden = !downloading;
  $("updateBar").value = percent || 0;
  $("updateHint").textContent =
    "Jarvis " +
    (version || d.version) +
    (hints[phase] ? " · " + hints[phase] : "");
  $("daily").checked = d.daily && d.packaged;
  $("daily").parentElement.hidden = !d.packaged;
}
$("upgrade").onclick = () => {
  const version = current?.update?.version;
  return version ? action("install", version) : action("scan");
};
$("daily").onchange = () => action("daily", $("daily").checked);
function paint(d) {
  paintUpdate(d);
  paintRecent(d.recent);
  $("studioInfo").textContent = studioText[d.voiceStudio] || "Checking…";
  $("openStudio").hidden = ["ready", "missing"].includes(d.voiceStudio);
  $("testVoice").hidden = d.voiceStudio !== "ready";
  $("routine").checked = d.review === "never";
  $("routine").disabled = !!d.active;
  $("spaceCard").hidden = !d.spaceSupported;
  $("desktopCard").hidden = d.provider === "minicpm";
  for (const id of ["spaceShortcuts", "shareDesktop", "shareControls"]) {
    $(id).disabled = !!d.active;
    $(id).checked = !!d[id];
  }
  $("chooseFile").disabled = !!d.active;
  $("forgetFile").disabled = !!d.active;
  $("showFile").disabled = !!d.active;
  $("showFile").hidden = $("forgetFile").hidden = !d.taskFile;
  $("taskFile").textContent =
    d.taskFile ||
    "No file chosen. Screenshots you save appear here too.";
  $("routineInfo").textContent =
    d.review === "never"
      ? "Hands-free is on. Jarvis never asks for approval and fixes its own mistakes. Press Esc to stop."
      : "Jarvis asks before some actions. Turn on hands-free to let it do everything you ask.";
  $("analyticsCard").hidden = !d.analyticsSupported;
  $("analytics").checked = !!d.analyticsEnabled;
  current = d;
  const names = {
    gemini: "Gemini Live",
    api: "OpenAI Realtime",
    openai: "OpenAI",
    chatgpt: "ChatGPT via Codex",
    google: "Google Gemini",
    routerlive: "Gemini via OpenRouter",
    custom: "Custom endpoint",
    local: "Local commands",
  };
  $("model").textContent = $("provider").textContent =
    names[d.provider] || d.provider;
  $("detail").textContent = d.configured
    ? (d.model || "Default model") +
      " · " +
      (d.direct
        ? "Direct voice available"
        : "Text and screenshots · Local dictation")
    : "No API key required for built-in commands.";
  $("hotkey").textContent = d.shortcut || "Use the sidebar";
  $("review").textContent =
    "Approvals: " +
    ({
      all: "Clicks & keys",
      clicks: "Clicks",
      never: "Never (hands-free)",
      matters: "Sensitive actions",
    }[d.review] || "Settings");
  $("hands").hidden = d.review !== "never";
  // Local dictation uses Windows speech; the Freefall test needs
  // the developer's Python environment.
  for (const el of all("[data-windows]")) el.hidden = d.windows === false;
  $("demo").hidden = !d.lab;
  if (typeof d.speak === "boolean") $("speak").checked = d.speak;
  if (typeof d.sound === "boolean") $("sound").checked = d.sound;
  for (const b of all("[data-theme]"))
    b.classList.toggle("selected", d.theme === b.dataset.theme);
  // Something ran: show what it changed.
  if (d.kind === "done" && !$("home").hidden) setTimeout(loadPc, 600, true);
  if (d.kind === "lab") lab = true;
  if (d.kind === "dictating") dictating = true;
  if (["stop", "error", "done", "dictated"].includes(d.kind)) {
    lab = false;
    dictating = false;
  }
  const listening = d.voice || dictating;
  $("privacy").textContent = d.startingMic
    ? "Mic starting"
    : d.muted
      ? "Mic muted · Tap Space to unmute"
      : listening
        ? "Mic on · Listening"
        : "Mic off";
  $("privacy").classList.toggle("on", !!listening);
  $("state").textContent = d.startingMic
    ? "Starting voice…"
    : d.muted
      ? "Muted"
      : lab
        ? "Testing Freefall"
        : listening
          ? "Listening…"
          : d.active
            ? "Working…"
            : "What can I do for you?";
  $("hint").textContent = d.startingMic
    ? "Wait for Listening before speaking."
    : d.muted
      ? "Nothing you say reaches the AI. Tap Space once to unmute."
      : lab
        ? "Scripted offline session"
        : d.voice
          ? "Voice and screen sharing active"
          : dictating
            ? "Speak one English command."
            : "Type a command or use the microphone.";
  $("wave").classList.toggle("active", !!(listening || d.active || lab));
  const micModel =
    d.provider === "chatgpt" &&
    d.direct &&
    (d.chatAudioModels?.includes(d.model) ? d.model : d.chatAudioModels?.[0]);
  $("mic").title = micModel
    ? "Start voice and share screen with " + micModel
    : d.direct
      ? "Start AI voice and share screen"
      : "Dictate one English command";
  if (micModel && micModel !== d.model)
    $("detail").textContent = "Text: " + d.model + " · Voice: " + micModel;
  $("liveReplies").checked = d.liveReplies !== false;
  if (d.jarvisKey) $("jarvisKey").value = d.jarvisKey;
  if (d.sleepAfter !== undefined) $("sleepAfter").value = String(d.sleepAfter);
  if (d.kind === "heard") heardNow = d.text || "";
  else if (["done", "reply", "stop", "ended", "error", "missed", "paused"].includes(d.kind)) heardNow = "";
  if (!$("chatHistory").hidden) loadChats();
  if (d.kind === "heard") {
    $("hint").textContent = "Heard · " + d.text;
    return;
  }
  if (d.kind === "dictating" && d.text.startsWith("Say your"))
    $("hint").textContent = d.text;
  if (d.text) {
    if (!$("history").hidden) loadActivity();
    $("latest").textContent = d.text + "  ›";
    if (d.kind === "error" || d.text.startsWith("Try open")) toast(d.text);
  }
}
async function action(op, data) {
  try {
    const d = await pilot.send(op, data);
    if (typeof d === "string") {
      toast(d);
      return false;
    }
    if (d) paint(d);
    return true;
  } catch {
    toast("Could not complete that action. Check Settings.");
    return false;
  }
}
pilot.watch(paint);
$("routine").onchange = async () => {
  await action("routine", $("routine").checked);
  await action("state");
};
for (const id of ["chooseFile", "showFile", "forgetFile"])
  $(id).onclick = () => action(id);
$("analytics").onchange = async () => {
  const box = $("analytics");
  box.disabled = true;
  try {
    if (!(await action("analytics", box.checked))) await action("state");
  } finally {
    box.checked = !!current.analyticsEnabled;
    box.disabled = false;
  }
};
pilot.transcript((s) => {
  tab("home");
  $("prompt").value = s;
  $("prompt").focus();
});
for (const b of all("[data-tab]")) b.onclick = () => tab(b.dataset.tab);
for (const b of all("[data-op]")) b.onclick = () => action(b.dataset.op);
for (const b of all("[data-theme]"))
  b.onclick = () => action("theme", b.dataset.theme);
for (const b of all("[data-text]"))
  b.onclick = () => {
    $("prompt").value = b.dataset.text;
    $("prompt").focus();
  };
$("sound").onchange = () => action("sound", $("sound").checked);
$("quit").onclick = () => pilot.send("quit");
$("prompt").addEventListener("focus", () => pilot.send("typing"));
$("speak").onchange = () => action("speak", $("speak").checked);
$("chatSearch").oninput = () => loadChats();
for (const id of ["spaceShortcuts", "shareDesktop", "shareControls"])
  $(id).onchange = async () => {
    if (!(await action(id, $(id).checked))) $(id).checked = !!current[id];
  };
$("jarvisKey").onchange = async () => {
  await action("jarvisKey", $("jarvisKey").value);
  // Taken by another app: show the key that still works.
  if (current?.jarvisKey) $("jarvisKey").value = current.jarvisKey;
};
$("sleepAfter").onchange = () => action("sleepAfter", $("sleepAfter").value);
$("liveReplies").onchange = () =>
  action("liveReplies", $("liveReplies").checked);
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText("http://localhost:11434/v1");
    toast("Copied http://localhost:11434/v1");
  } catch {
    toast("http://localhost:11434/v1");
  }
};
$("memSearch").oninput = () => loadMemory();
$("actSearch").oninput = () => loadActivity();
for (const b of all("[data-show]"))
  b.onclick = () => {
    actShow = b.dataset.show;
    for (const o of all("[data-show]")) o.classList.toggle("selected", o === b);
    loadActivity();
  };
$("clear").onclick = async () => {
  if (!confirm("Clear all activity? This cannot be undone.")) return;
  await pilot.send("clearActivity");
  loadActivity();
  $("latest").textContent = "View activity";
};
document.querySelector("#home form").onsubmit = async (e) => {
  e.preventDefault();
  const v = $("prompt").value;
  if (v.trim() && (await action("send", v)) && $("prompt").value === v)
    $("prompt").value = "";
};
document.onkeydown = (e) => {
  if (e.key === "Escape") action("stop");
};
tab("home");
action("state");
