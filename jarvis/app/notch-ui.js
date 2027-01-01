const $ = (id) => document.getElementById(id);
const island = $("island");
const api = window.jarvisNotch;

let state = {
  mode: "idle", // idle | listening | working | muted | done | error
  status: "",
  userSaid: "",
  reply: "",
  providerLabel: "Jarvis",
  combo: [],
  comboEnabled: false,
  history: [],
  media: null,
  art: null,
  lyrics: null,
  lyricsOffset: 0,
  autoSync: true,
  subtitlesOn: false,
  speech: "",
  news: [],
  newsCategory: "ai",
  newsStatus: "",
  notice: null,
  mediaStatus: "",
  voiceStatus: "off",
  dashboardVisible: true,
  pc: null,
  toast: null,
};

let tab = "now"; // now | music | controls | news
let tabChosen = false; // by the person, since Jarvis started
let hovered = false;
let focusedInput = false;
let ghost = false;
let toastTimer = null;
let dragging = null;
let liveLevels = [0.22, 0.35, 0.28, 0.32, 0.2];
let lastLevelsAt = 0;
let lastArtKey = "";
let lastExpandedSig = "";
let lastToastAt = 0;
let artVersion = 0;
let mouseAt = { x: -1, y: -1 };

const SPARK_SVG = `<svg class="spark" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><path d="M1 27 13 4Q16 -1 19 4L31 27 17 21 10 25 16 11 7 27Z"/><circle cx="16" cy="27" r="2"/></svg>`;

const ICONS = {
  now: "M3 10 12 3 21 10V21H15V14H9V21H3Z",
  music: "M9 18V5l11-2v13M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM17 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  controls: "M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  news: "M4 5h13v14H6a2 2 0 0 1-2-2ZM17 9h3v8a2 2 0 0 1-2 2M7.5 9h6M7.5 12.5h6M7.5 16H11",
  mic: "M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0ZM5 10a7 7 0 0 0 14 0M12 17v4",
  stop: "M7 7h10v10H7Z",
  send: "M12 20V4M5 11l7-7 7 7",
  chat: "M4 5h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4V7a2 2 0 0 1 2-2Z",
  window: "M3 5h18v14H3ZM3 9h18",
  close: "M6 6l12 12M18 6L6 18",
  pin: "M12 4v12M6 10l6-6 6 6M5 20h14",
  sound: "M4 9v6h4l5 4V5L8 9ZM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12",
  sun: "M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4",
  wifi: "M3 9.5a13 13 0 0 1 18 0M6.3 13a8.2 8.2 0 0 1 11.4 0M9.4 16.3a3.8 3.8 0 0 1 5.2 0M12 19.5v.1",
  bluetooth: "M7 7.5 17 16.5 12 21V3l5 4.5L7 16.5",
  moon: "M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z",
  camera: "M4 8h3.5L9 5.5h6L16.5 8H20v11H4ZM8.8 13.2a3.2 3.2 0 1 0 6.4 0 3.2 3.2 0 1 0-6.4 0",
  lock: "M6 11h12v9H6ZM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  refresh: "M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6",
  prev: "M18 6v12l-9-6ZM6 6v12",
  next: "M6 6v12l9-6ZM18 6v12",
  play: "M8 5v14l11-7Z",
  pause: "M8 5v14M16 5v14",
  full: "M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5",
  small: "M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5",
};
const icon = (name) =>
  `<svg class="ico" data-ico="${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

function esc(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtTime(ts) {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function fmtSec(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function applyAccentFromArt(dataUrl) {
  if (!dataUrl) {
    lastArtKey = "";
    document.documentElement.style.setProperty("--accent", "#f59e0b");
    document.documentElement.style.setProperty("--accent-rgb", "245, 158, 11");
    return;
  }
  if (dataUrl === lastArtKey) return;
  lastArtKey = dataUrl;
  const img = new Image();
  img.onload = () => {
    // A slower, older cover must not recolor a newer song.
    if (lastArtKey !== dataUrl) return;
    try {
      const c = document.createElement("canvas");
      c.width = c.height = 16;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0, 16, 16);
      const d = ctx.getImageData(0, 0, 16, 16).data;
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        if (lum > 35 && lum < 235) {
          r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
        }
      }
      if (n > 0) {
        r = Math.round(Math.min(255, (r / n) * 1.15));
        g = Math.round(Math.min(255, (g / n) * 1.15));
        b = Math.round(Math.min(255, (b / n) * 1.15));
        document.documentElement.style.setProperty("--accent", `rgb(${r},${g},${b})`);
        document.documentElement.style.setProperty("--accent-rgb", `${r}, ${g}, ${b}`);
      }
    } catch { }
  };
  img.src = dataUrl;
}

function currentPosition(withOffset = false) {
  const m = state.media;
  if (!m) return 0;
  let pos = Number(m.position) || 0;
  if (m.playing && m.updatedAt) {
    pos += ((Date.now() - m.updatedAt) / 1000) * (Number(m.rate) || 1);
  }
  const base = Math.max(0, m.duration ? Math.min(m.duration, pos) : pos);
  return withOffset ? Math.max(0, base + (Number(state.lyricsOffset) || 0)) : base;
}

// The last words that were spoken, as many as fit in the closed notch.
function spokenTail(max = 46) {
  const s = state.media?.playing ? String(state.speech || "") : "";
  if (s.length <= max) return s;
  const cut = s.slice(-max);
  return "… " + cut.slice(cut.indexOf(" ") + 1);
}
// What the closed notch shows of a song or a video.
const wordsNow = () => (state.media?.playing && (getLyricSlice()?.curr || followedLine())) || spokenTail();
const untimed = () => !!(Array.isArray(state.lyrics) && state.lyrics[0]?.plain);
// The words as the song has them, while the captions still fit the line.
function followedLine() {
  if (!untimed() || Date.now() - (state.lyricLineAt || 0) > 7000) return "";
  return state.lyrics[state.lyricLine]?.text || "";
}
// Marks the line being sung and keeps it in view, unless the person scrolls.
let readAt = 0,
  followed = -1;
function followInPanel(jump = false) {
  const box = document.querySelector(".lyrics-box.plain");
  if (!box) return;
  const line = untimed() ? (state.lyricLine ?? -1) : lineNow();
  const row = box.querySelector(`[data-i="${line}"]`);
  for (const el of box.querySelectorAll(".lyric-line")) el.classList.toggle("active", el === row);
  if (!row || (line === followed && !jump) || Date.now() - readAt < 8000) return;
  followed = line;
  box.scrollTo({ top: row.offsetTop - box.clientHeight / 2, behavior: jump ? "auto" : "smooth" });
}
// While Jarvis listens, what the person said shows for a few seconds. Then the
// lyrics or captions come back; the icon still says that Jarvis listens.
let talk = "",
  talkAt = 0;
function wordsShown(now = Date.now()) {
  const busy = ["listening", "muted", "working"].includes(state.mode);
  const key = busy ? state.mode + "\n" + state.userSaid : "";
  if (key !== talk) {
    talk = key;
    talkAt = now;
  }
  if (state.mode === "working" || (busy && now - talkAt < 5000)) return "";
  return wordsNow();
}

function getLyricSlice() {
  const lines = state.lyrics;
  if (!Array.isArray(lines) || !lines.length || lines[0].plain) return null;
  if (lines[0]?.instrumental) {
    return { prev: "", curr: "♪ Instrumental", next: "", prevT: null, currT: null, nextT: null, music: true, instrumental: true };
  }
  const pos = currentPosition(true);
  const firstVocal = lines.find((l) => !l.music && l.text);
  // Before the first vocal line -> intro music!
  if (pos + 0.35 < lines[0].t) {
    return {
      prev: "♪ Intro",
      curr: "♪ Music",
      next: firstVocal?.text || "",
      prevT: 0,
      currT: null,
      nextT: firstVocal ? firstVocal.t : null,
      music: true,
    };
  }
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].t <= pos + 0.35) idx = i;
    else break;
  }
  const cur = lines[idx];
  const prevObj = lines.slice(0, idx).reverse().find((l) => !l.music && l.text) || null;
  const nextObj = lines.slice(idx + 1).find((l) => !l.music && l.text) || null;
  if (cur.music || !cur.text) {
    return {
      prev: prevObj?.text || "",
      curr: "♪ Music",
      next: nextObj?.text || "",
      prevT: prevObj ? prevObj.t : null,
      currT: cur.t,
      nextT: nextObj ? nextObj.t : null,
      music: true,
    };
  }
  return {
    prev: prevObj?.text || "",
    curr: cur.text,
    next: nextObj?.text || "",
    prevT: prevObj ? prevObj.t : null,
    currT: cur.t,
    nextT: nextObj ? nextObj.t : null,
    music: false,
  };
}

// Four lines of the song, always in view while it plays. The wheel scrolls
// them, a click opens the whole notch, and the corner makes it bigger.
// The lyrics over the whole notch. They stay open for every song that has
// lyrics, also without the pointer on them, until the same button is pressed.
let full = false;
let fullFrom = "music";
try {
  full = localStorage.getItem("lyrics-full") === "1";
} catch {}
function setFull(on) {
  full = on;
  try {
    localStorage.setItem("lyrics-full", on ? "1" : "0");
  } catch {}
}
const staysFull = () => full && hasCard();
// What Jarvis has to say goes where the singer's name is.
const fullLine = (singer) =>
  state.toast?.text || state.toast?.title || cardHead() || singer;
const canFull = () => !!(state.media?.title && Array.isArray(state.lyrics) && state.lyrics.some((l) => l.text));
const isFull = () => full && tab === "music" && canFull();
const lyricRows = () =>
  state.lyrics
    .map((l, i) =>
      !l.text
        ? ""
        : `<div class="lyric-line" data-i="${i}" ${l.plain ? "" : `data-seek-t="${l.t}" title="Play from ${fmtSec(l.t)}"`}>${esc(l.text)}</div>`,
    )
    .join("");
let reading = false, // the pointer is on the lyrics
  cardReadAt = 0,
  cardOf = null,
  cardLine = -2;
// Width of the card and height of its lines, as the person left them.
const cardSize = { w: 400, h: 88 };
let resizing = null;
function setCardSize(w, h) {
  cardSize.w = Math.round(Math.min(500, Math.max(280, Number(w) || 400)));
  cardSize.h = Math.round(Math.min(374, Math.max(66, Number(h) || 88)));
  cardLine = -2; // brings the line being sung back into view
  syncSize();
}
// Paused, the lyrics stay for ten minutes from the last time the song played
// or the pointer was on the notch.
const PAUSED_FOR = 600000;
let playedAt = Date.now();
const hasCard = () =>
  !!((state.media?.playing || (state.media?.title && (reading || Date.now() - playedAt < PAUSED_FOR))) && Array.isArray(state.lyrics) && state.lyrics.some((l) => l.text));
function cardHead() {
  if (state.mode === "working") return state.status || "Working…";
  if (state.mode !== "listening" && state.mode !== "muted") return "";
  wordsShown(); // notes when the person last spoke
  if (state.userSaid && Date.now() - talkAt < 5000) return `You: ${state.userSaid}`;
  return state.mode === "muted" ? "Muted" : "Listening…";
}
function lineNow() {
  if (untimed()) return Date.now() - (state.lyricLineAt || 0) < 20000 ? (state.lyricLine ?? -1) : -1;
  const pos = currentPosition(true) + 0.35;
  let at = -1;
  state.lyrics.forEach((l, i) => {
    if (l.t <= pos && l.text) at = i;
  });
  return at;
}
function updateCard() {
  const list = $("lc-list");
  if (cardOf !== state.lyrics) {
    cardOf = state.lyrics;
    cardLine = -2;
    cardReadAt = 0;
    list.innerHTML = state.lyrics
      .map((l, i) => (l.text ? `<div class="lc-line" data-i="${i}">${esc(l.text)}</div>` : ""))
      .join("");
    list.scrollTop = 0;
  }
  list.classList.toggle("timed", !untimed());
  // Real sound moves the waves. Without its levels they move by themselves.
  const m = state.media;
  const waves = $("lc-waves");
  if (!waves.firstChild) waves.innerHTML = renderEqHtml(5);
  waves.firstElementChild.classList.toggle("anim", m.playing && Date.now() - lastLevelsAt > 900);
  waves.firstElementChild.classList.toggle("paused", !m.playing);
  if (m.playing) playedAt = Date.now();
  else for (const bar of waves.querySelectorAll("i")) bar.style.transform = "";
  const name = m.displayTitle || m.title;
  if ($("lc-name").textContent !== name) $("lc-name").textContent = name;
  const time = fmtSec(currentPosition()) + (m.duration ? ` / ${fmtSec(m.duration)}` : "");
  if ($("lc-time").textContent !== time) $("lc-time").textContent = time;
  const art = $("lc-art");
  if (art.dataset.art !== (state.art || "none")) {
    art.dataset.art = state.art || "none";
    art.style.backgroundImage = state.art ? `url('${state.art}')` : "";
    art.innerHTML = state.art ? "" : icon("music");
  }
  const button = m.playing ? "pause" : "play";
  if ($("lc-play").firstElementChild?.dataset.ico !== button) $("lc-play").innerHTML = icon(button);
  const head = cardHead();
  if ($("lc-head").textContent !== head) $("lc-head").textContent = head;
  $("lc-head").hidden = !head;
  const line = lineNow();
  // Someone scrolls: leave the list where they put it for a while.
  if (Date.now() - cardReadAt < 8000) cardLine = -2;
  if (line === cardLine) return;
  const el = list.querySelector(`[data-i="${line}"]`);
  for (const old of list.querySelectorAll(".active")) if (old !== el) old.classList.remove("active");
  el?.classList.add("active");
  if (Date.now() - cardReadAt < 8000) return;
  cardLine = line;
  // The line being sung is in the upper third, so that the next ones show.
  if (el)
    list.scrollTo({
      top: el.offsetTop - Math.max(22, Math.floor(cardSize.h / 66) * 22),
      behavior: resizing ? "auto" : "smooth",
    });
}

function setModeClass(viewMode) {
  island.classList.remove("mode-lyrics", "mode-compact", "mode-toast", "mode-expanded");
  island.classList.add("mode-" + viewMode);
}

function measureExpandedHeight() {
  const inner = $("expanded");
  if (!inner) return 260;
  return Math.min(460, Math.max(200, inner.scrollHeight + 4));
}

let settle;
function syncSize() {
  const alone = !hovered && !focusedInput && staysFull();
  if (alone && (tab !== "music" || !document.querySelector(".lyrics-box.full"))) {
    tab = "music";
    renderExpanded();
  }
  const expanded = hovered || focusedInput || alone;
  if (expanded) {
    setModeClass("expanded");
    island.style.width = "430px";
    island.style.borderRadius = "26px";
    // Now, and once more when the width has settled. Not on the next frame: a
    // window that is not drawn has none, and would stay as low as the pill.
    const grow = () => {
      if (!island.classList.contains("mode-expanded")) return;
      const h = measureExpandedHeight();
      // Smaller at once: shrinking slowly shows an empty box below.
      island.classList.toggle("snap", h < island.offsetHeight);
      island.style.height = h + "px";
    };
    grow();
    clearTimeout(settle);
    settle = setTimeout(grow, 450);
    return;
  }

  if (state.toast) {
    setModeClass("toast");
    island.style.width = "350px";
    island.style.height = "64px";
    island.style.borderRadius = "24px";
    return;
  }

  if (hasCard()) {
    updateCard();
    island.classList.remove("snap");
    setModeClass("lyrics");
    island.dataset.empty = "false";
    island.style.width = cardSize.w + "px";
    island.style.height = cardSize.h + ($("lc-head").hidden ? 49 : 71) + "px";
    island.style.borderRadius = "20px";
    return;
  }

  island.classList.remove("snap");
  setModeClass("compact");
  const hasMedia = !!(state.media && state.media.title);
  const active =
    state.mode === "listening" ||
    state.mode === "working" ||
    state.mode === "muted" ||
    hasMedia;
  island.dataset.empty = active ? "false" : "true";
  island.style.width = !active ? "196px" : wordsShown() && hasMedia ? "400px" : "290px";
  island.style.height = "34px";
  island.style.borderRadius = "17px";
}

function renderEqHtml(count = 5) {
  const fresh = Date.now() - lastLevelsAt < 900;
  const active = !!state.media?.playing || state.mode === "listening" || state.mode === "working";
  const useFallbackAnim = active && !fresh;
  const bars = Array.from({ length: count }, (_, i) => {
    const v = Math.max(0.18, Math.min(1, liveLevels[i] ?? 0.25));
    return `<i data-bar="${i}" style="transform:scaleY(${v.toFixed(2)})"></i>`;
  }).join("");
  return `<div class="eq${useFallbackAnim ? " anim" : ""}" id="live-eq">${bars}</div>`;
}

function renderCompact() {
  const left = $("c-left");
  const text = $("c-text");
  const right = $("c-right");
  const playing = !!state.media?.playing;
  const words = wordsShown();

  if (state.mode === "muted") {
    left.innerHTML = SPARK_SVG.replace('class="spark"', 'class="spark muted"');
    text.textContent = words || "Muted";
    text.className = "c-text muted";
    right.innerHTML = "";
  } else if (state.mode === "listening") {
    left.innerHTML = SPARK_SVG.replace('class="spark"', 'class="spark listening"');
    text.textContent = words || (state.userSaid ? `You: ${state.userSaid}` : "Listening…");
    text.className = "c-text accent";
    right.innerHTML = renderEqHtml(5);
  } else if (state.mode === "working") {
    left.innerHTML = SPARK_SVG.replace('class="spark"', 'class="spark working"');
    text.textContent = state.status || (state.userSaid ? `You: ${state.userSaid}` : "Working…");
    text.className = "c-text accent";
    right.innerHTML = renderEqHtml(5);
  } else if (state.media && state.media.title) {
    left.innerHTML = state.art
      ? `<div class="mini-art" style="background-image:url('${esc(state.art)}')"></div>`
      : SPARK_SVG;
    text.textContent = words || `${state.media.displayTitle || state.media.title}`;
    text.className = playing ? "c-text accent" : "c-text muted";
    right.innerHTML = playing ? renderEqHtml(5) : `<div class="eq paused"><i></i><i></i><i></i><i></i><i></i></div>`;
  } else {
    left.innerHTML = SPARK_SVG;
    text.textContent = "Jarvis";
    text.className = "c-text muted";
    right.innerHTML = "";
  }

  island.classList.toggle(
    "glow",
    state.mode === "listening" || state.mode === "working" || playing,
  );
  island.classList.toggle("attention", state.mode === "error");
}

function renderToast() {
  const t = state.toast;
  if (!t) {
    $("toast").innerHTML = "";
    return;
  }
  const iconCls = t.kind === "error" ? "err" : t.kind === "warn" ? "warn" : "";
  const glyph = t.kind === "error" ? "!" : "✓";
  $("toast").innerHTML = `
    <div class="t-icon ${iconCls}">${glyph}</div>
    <div class="t-body">
      <div class="t-title">${esc(t.title || "Jarvis")}</div>
      <div class="t-sub">${esc(t.text || "")}</div>
    </div>
  `;
}

// A redraw between press and release would take the button away and the click
// with it. Hold still until the mouse button is up.
let pressing = false,
  redraw = false;
window.addEventListener("mousedown", () => (pressing = true), true);
window.addEventListener(
  "mouseup",
  () =>
    setTimeout(() => {
      pressing = false;
      if (redraw) render();
      redraw = false;
    }),
  true,
);
function renderExpanded() {
  if (pressing) {
    redraw = true;
    return;
  }
  // Redrawing would drop a slider someone is moving.
  if (document.querySelector('input[type="range"]:active')) return;
  const el = $("expanded");
  const isLive = state.mode === "listening" || state.mode === "working";
  const badgeText =
    state.mode === "listening"
      ? "Listening"
      : state.mode === "working"
        ? "Working"
        : state.mode === "muted"
          ? "Muted"
          : state.providerLabel || "Ready";

  let body = "";
  if (tab === "now") {
    const m = state.media;
    const nowPlayingCard =
      m && m.title
        ? `<div class="music-card mini" data-tab="music">
            <div class="art-lg" style="${state.art ? `background-image:url('${esc(state.art)}')` : ""}">${state.art ? "" : icon("music")}</div>
            <div class="music-meta">
              <div class="music-title">${esc(m.displayTitle || m.title)}</div>
              <div class="music-artist">${esc(m.displayArtist || m.artist || (m.playing ? "Playing" : "Paused"))}</div>
            </div>
            ${m.playing ? renderEqHtml(5) : ""}
          </div>`
        : "";
    const at = (role) => fmtTime((state.history || []).findLast((h) => h.role === role)?.at);
    const youHtml = state.userSaid
      ? `<div class="said">${esc(state.userSaid)}<time>${at("user")}</time></div>`
      : m && m.title
        ? ""
        : `<div class="empty-note">Press Ctrl twice and talk, or type below.<br />Try “volume 40” or “open Spotify”.</div>`;
    const replyHtml = state.reply
      ? `<div class="bubble">${esc(state.reply)}</div>`
      : "";
    const n = state.notice;
    const noticeHtml = n
      ? `<div class="bubble"><div class="b-label"><span>${esc(n.title || "Jarvis")}</span></div><div class="b-text">${esc(n.text)}</div>
          <div class="actions-row">${["left", "right"]
            .filter((side) => n[side])
            .map((side) => `<button type="button" class="btn sm" data-notice="${side}">${esc(n[side].label)}</button>`)
            .join("")}</div></div>`
      : "";
    body = `
      ${nowPlayingCard}
      ${youHtml}
      ${noticeHtml || replyHtml}
      <form class="ask-row" id="notch-ask-form">
        <input class="ask-input" id="notch-ask-input" placeholder="Ask Jarvis…" aria-label="Ask Jarvis" autocomplete="off" />
        <button type="submit" class="round pri" title="Send" aria-label="Send">${icon("send")}</button>
      </form>
      <div class="dock">
        <button type="button" class="dock-btn ${isLive ? "hot" : ""}" data-act="${isLive ? "stop" : "listen"}">${icon(isLive ? "stop" : "mic")}${isLive ? "Stop" : "Talk"}</button>
        ${state.mode === "listening" || state.mode === "muted" ? `<button type="button" class="dock-btn" data-act="mute">${icon("mic")}${state.mode === "muted" ? "Unmute" : "Mute"}</button>` : ""}
        <button type="button" class="dock-btn" data-act="history">${icon("chat")}History</button>
        <button type="button" class="dock-btn" data-act="dashboard">${icon("window")}${state.dashboardVisible ? "Hide app" : "Open app"}</button>
      </div>
    `;
  } else if (tab === "music") {
    const m = state.media;
    if (!m || !m.title) {
      body = state.mediaStatus
        ? `<div class="empty-note">${esc(state.mediaStatus)}</div>`
        : `<div class="empty-note">Play any song on Spotify, Chrome, or YouTube to see album art, live lyrics &amp; beat visualizer here.</div>`;
    } else {
      const pos = currentPosition();
      const dur = Number(m.duration) || 0;
      const lyr = getLyricSlice();
      const showTitle = m.displayTitle || m.title;
      const showArtist = m.displayArtist || m.artist || m.album || "Unknown artist";
      const isPlain = untimed();
      const captionMeta = [showArtist, m.album, m.app].filter(Boolean).join(" · ");
      const lyricsHtml = lyr && lyr.instrumental
        ? `<div class="lyrics-box">
            <div class="lyric-line">Music only</div>
            <div class="lyric-line active">♪ Instrumental</div>
            <div class="lyric-line">${esc(captionMeta)}</div>
          </div>`
        : lyr && !isPlain
          ? `<div class="lyrics-box">
              <div class="lyric-line" ${lyr.prevT != null ? `data-seek-t="${lyr.prevT}" title="Jump back to ${fmtSec(lyr.prevT)}"` : ""}>${esc(lyr.prev)}</div>
              <div class="lyric-line active" ${lyr.currT != null ? `data-seek-t="${lyr.currT}" title="Replay from ${fmtSec(lyr.currT)}"` : ""}>${esc(lyr.curr || "♪ Music")}</div>
              <div class="lyric-line" ${lyr.nextT != null ? `data-seek-t="${lyr.nextT}" title="Jump forward to ${fmtSec(lyr.nextT)}"` : ""}>${esc(lyr.next)}</div>
            </div>`
          : isPlain
            ? `<div class="lyrics-box plain">${lyricRows()}</div>`
            : `<div class="lyrics-box">
                <div class="lyric-line">${esc(m.playing ? "Now Playing" : "Paused")}${m.app ? " · " + esc(m.app) : ""}</div>
                <div class="lyric-line active" id="m-speech">${esc(state.speech || showTitle)}</div>
                <div class="lyric-line">${esc(captionMeta || "Audio playing")}</div>
              </div>`;
      const off = Number(state.lyricsOffset) || 0;
      const offLabel = off === 0 ? (state.lyrics?.[0]?.approx ? "Timing may be off" : "In sync") : `${off > 0 ? "+" : ""}${off.toFixed(1)}s`;
      const seekHtml = `
        <div class="seek-wrap">
          <span id="m-pos">${fmtSec(pos)}</span>
          <input type="range" class="seek-bar" id="m-seek" min="0" max="${Math.max(1, Math.floor(dur))}" value="${Math.floor(pos)}" />
          <span id="m-dur">${fmtSec(dur)}</span>
        </div>
        <div class="media-ctrls">
          <button type="button" class="media-btn" data-act="media-prev" title="Previous" aria-label="Previous">${icon("prev")}</button>
          <button type="button" class="media-btn play" data-act="media-toggle" title="Play or pause" aria-label="Play or pause">${icon(m.playing ? "pause" : "play")}</button>
          <button type="button" class="media-btn" data-act="media-next" title="Next" aria-label="Next">${icon("next")}</button>
        </div>`;
      body = isFull() ? `
        <div class="full-head">
          <div class="mini-art" style="${state.art ? `background-image:url('${esc(state.art)}')` : ""}">${state.art ? "" : icon("music")}</div>
          <div class="music-meta">
            <div class="music-title">${esc(showTitle)}</div>
            <div class="music-artist" id="m-line">${esc(fullLine(showArtist))}</div>
          </div>
          ${renderEqHtml(5)}
        </div>
        <div class="lyrics-box plain full ${isPlain ? "" : "timed"}">${lyricRows()}</div>
        ${seekHtml}
      ` : `
        <div class="music-card">
          <div class="art-lg" style="${state.art ? `background-image:url('${esc(state.art)}')` : ""}">${state.art ? "" : icon("music")}</div>
          <div class="music-meta">
            <div class="music-title">${esc(showTitle)}</div>
            <div class="music-artist">${esc(showArtist)}</div>
          </div>
          ${renderEqHtml(5)}
        </div>
        ${seekHtml}
        ${canFull() ? "" : lyricsHtml}
        <div class="enhance-row">
          <div class="enhance-group" ${isPlain || !lyr || lyr.instrumental ? "hidden" : ""}>
            <button type="button" class="btn xs" data-sync="-0.5" title="Lyrics later" aria-label="Lyrics half a second later">−</button>
            <button type="button" class="btn xs sync-label" data-sync="0" title="Reset lyrics timing">${esc(offLabel)}</button>
            <button type="button" class="btn xs" data-sync="0.5" title="Lyrics sooner" aria-label="Lyrics half a second sooner">+</button>
            <button type="button" class="btn xs" data-act="sync-vocal" title="Press when the singing starts">Singing now</button>
          </div>
          <button type="button" class="btn xs ${state.subtitlesOn ? "active-pill" : ""}" data-act="toggle-subtitles">Captions ${state.subtitlesOn ? "on" : "off"}</button>
          ${state.subtitlesOn ? `<button type="button" class="btn xs ${state.googleCaptions ? "active-pill" : ""}" data-act="toggle-google-captions" title="Send this PC's sound to Google when a video has no captions of its own">Google ${state.googleCaptions ? "on" : "off"}</button>` : ""}
        </div>
      `;
    }
  } else if (tab === "news") {
    const cat = state.newsCategory || "ai";
    const items = state.news || [];
    body = `
      <div class="news-pills">
        <button type="button" class="news-pill ${cat === "ai" ? "active" : ""}" data-news="ai">AI</button>
        <button type="button" class="news-pill ${cat === "xai" ? "active" : ""}" data-news="xai">X / Buzz</button>
        <button type="button" class="news-pill ${cat === "india" ? "active" : ""}" data-news="india">India</button>
        <button type="button" class="news-pill ${cat === "world" ? "active" : ""}" data-news="world">World</button>
        <button type="button" class="btn sm push" data-act="news-refresh" title="Refresh" aria-label="Refresh">${icon("refresh")}</button>
      </div>
      ${items.length
        ? items
          .slice(0, 10)
          .map(
            (n) => `
          <div class="news-item" data-open-url="${esc(n.url)}">
            <div class="n-title">${esc(n.title)}</div>
            <div class="n-meta">${esc(n.source || "Web")} · ${fmtTime(n.at)}</div>
          </div>`,
          )
          .join("")
        : `<div class="empty-note">${state.newsStatus === "failed" ? "Couldn’t load the news. Check your connection and refresh." : "Loading live updates…"}</div>`}
    `;
  } else if (tab === "controls") {
    const pc = state.pc;
    const range = (name, ic, label) =>
      pc[name] === null
        ? ""
        : `<label class="level">${icon(ic)}<input type="range" class="seek-bar" data-level="${name}" min="${name === "brightness" ? 5 : 0}" max="100" value="${pc[name]}" style="--at:${pc[name]}%" aria-label="${label}" /><span>${pc[name]}%</span></label>`;
    const flip = (on, ic, label, off, back) =>
      on === null
        ? ""
        : `<button type="button" class="tile" aria-pressed="${!!on}" data-system="${on ? off : back}">${icon(ic)}${label}</button>`;
    const not = (v) => (v === null ? null : !v);
    body = pc
      ? `${range("volume", "sound", "Volume")}${range("brightness", "sun", "Brightness")}
        <div class="tiles">
          ${flip(pc.wifi, "wifi", "Wi-Fi", "wifi_off", "wifi_on")}
          ${flip(pc.bluetooth, "bluetooth", "Bluetooth", "bluetooth_off", "bluetooth_on")}
          ${flip(not(pc.muted), "sound", "Sound", "mute", "unmute")}
          ${flip(not(pc.micMuted), "mic", "Mic", "mic_mute", "mic_unmute")}
          ${flip(pc.dark, "moon", "Dark", "light_mode", "dark_mode")}
          <button type="button" class="tile" data-ask="save screenshot">${icon("camera")}Screenshot</button>
          <button type="button" class="tile" data-ask="show desktop">${icon("window")}Desktop</button>
          <button type="button" class="tile" data-system="lock">${icon("lock")}Lock</button>
        </div>
        <div class="pc-line">${[
          pc.battery !== null && `Battery ${pc.battery}%`,
          pc.memory !== null && `Memory ${pc.memory}%`,
          pc.diskFree !== null && `${pc.diskFree} GB free`,
        ]
          .filter(Boolean)
          .map((t) => `<span>${esc(t)}</span>`)
          .join("")}</div>`
      : `<div class="empty-note">Reading this PC…</div>`;
  }

  const prevAsk = $("notch-ask-input");
  const kept = [prevAsk]
    .filter(Boolean)
    .map((el) => ({
      id: el.id,
      value: el.value,
      focused: document.activeElement === el,
      start: el.selectionStart,
      end: el.selectionEnd,
    }));
  // With lyrics every tab has one size, and the lyrics below its own part.
  const shared = canFull() && !isFull();
  if (shared)
    body = `<div class="tab-part">${body}</div>
      <div class="lyrics-box plain fill ${untimed() ? "" : "timed"}">${lyricRows()}</div>`;
  el.classList.toggle("with-lyrics", shared);
  const scroller = () => document.querySelector(".tab-part") || document.querySelector(".panel-body");
  const scrolled = scroller()?.scrollTop || 0;
  const scrolledTab = el.dataset.shown;
  const readTo = document.querySelector(".lyrics-box.plain");
  const readFrom = readTo && readTo.classList.contains("full") === isFull() && readTo.firstElementChild?.textContent === state.lyrics?.[0]?.text ? readTo.scrollTop : null;

  el.innerHTML = `
    <div class="head">
      <div class="head-left">
        ${SPARK_SVG}
        <span class="brand-title">Jarvis</span>
        <span class="pill-badge ${isLive ? "live" : ""}">${esc(badgeText)}</span>
      </div>
      ${canFull() ? `<button type="button" class="round full-btn" data-act="lyrics-full" title="${isFull() ? "Smaller" : "Bigger lyrics"}" aria-label="${isFull() ? "Smaller" : "Bigger lyrics"}">${icon(isFull() ? "small" : "full")}</button>` : ""}
      <button type="button" class="round" data-act="home" title="Back to the top. Drag to move, hold Ctrl to click through." aria-label="Move back to the top">${icon("pin")}</button>
      <button type="button" class="round" data-act="close" title="Close the notch. Opening Jarvis or its shortcut brings it back." aria-label="Close the notch">${icon("close")}</button>
    </div>
    <div class="tabs" ${isFull() ? "hidden" : ""}>${[
      ["now", "Home"],
      ["music", "Music"],
      ["controls", "Controls"],
      ["news", "News"],
    ]
      .map(
        ([id, name]) =>
          `<button type="button" class="tab ${tab === id ? "active" : ""}" data-tab="${id}">${icon(id)}${name}</button>`,
      )
      .join("")}</div>
    <div class="panel-body">${body}</div>
  `;

  // Half-typed text and the reading position survive a redraw.
  for (const old of kept) {
    const input = $(old.id);
    if (!input) continue;
    input.value = old.value;
    if (old.focused) {
      input.focus();
      input.setSelectionRange(old.start, old.end);
    }
  }
  el.dataset.shown = tab;
  if (scrolledTab === tab)
    scroller().scrollTop = scrolled;
  const list = document.querySelector(".lyrics-box.plain");
  if (list) {
    if (readFrom != null) list.scrollTop = readFrom;
    else readAt = 0;
    for (const kind of ["wheel", "pointerdown"])
      list.addEventListener(kind, () => (readAt = Date.now()), { passive: true });
    followInPanel(readFrom == null || scrolledTab !== tab);
  }
}

function render(forceExpanded = true) {
  applyAccentFromArt(state.art);
  renderCompact();
  renderToast();
  if (forceExpanded) renderExpanded();
  syncSize();
}

function updateMusicInPlace() {
  const m = state.media;
  if (!m) return;
  const pos = currentPosition();
  const dur = Number(m.duration) || 0;
  const posEl = $("m-pos");
  const durEl = $("m-dur");
  const seekEl = $("m-seek");
  if (posEl) posEl.textContent = fmtSec(pos);
  if (durEl) durEl.textContent = fmtSec(dur);
  if (seekEl && document.activeElement !== seekEl) {
    seekEl.max = String(Math.max(1, Math.floor(dur)));
    seekEl.value = String(Math.floor(pos));
  }
  const playBtn = document.querySelector('.media-btn.play[data-act="media-toggle"]');
  if (playBtn) {
    const name = m.playing ? "pause" : "play";
    if (playBtn.firstElementChild?.dataset.ico !== name) playBtn.innerHTML = icon(name);
  }
  const said = $("m-line");
  if (said) {
    const text = fullLine(m.displayArtist || m.artist || m.album || "Unknown artist");
    if (said.textContent !== text) said.textContent = text;
  }
  const spoken = $("m-speech");
  if (spoken) spoken.textContent = state.speech || m.displayTitle || m.title;
  followInPanel();
  const lyr = getLyricSlice();
  if (lyr) {
    const isPlain = !!(Array.isArray(state.lyrics) && state.lyrics[0]?.plain);
    const lines = document.querySelectorAll(".lyrics-box:not(.plain) .lyric-line");
    if (lines.length === 3) {
      const topText = lyr.instrumental ? "Music only" : isPlain ? "Lyrics · unsynced" : lyr.prev;
      const midText = lyr.curr || "♪ Music";
      if (lines[0].textContent !== topText) lines[0].textContent = topText;
      if (lines[1].textContent !== midText) lines[1].textContent = midText;
      if (lines[2].textContent !== lyr.next) lines[2].textContent = lyr.next;
      if (!isPlain && !lyr.instrumental) {
        const ts = [lyr.prevT, lyr.currT, lyr.nextT];
        ts.forEach((t, i) => {
          if (t != null) lines[i].dataset.seekT = String(t);
          else delete lines[i].dataset.seekT;
        });
      }
    }
  }
}

let hadWords = false;
// Tick every 500ms to keep seek bar & live lyrics in sync while music plays.
setInterval(() => {
  if (state.media?.playing) playedAt = Date.now();
  const left = !hovered && !focusedInput && island.classList.contains("mode-expanded");
  if (!state.media?.playing && !left && !island.classList.contains("mode-lyrics")) return;
  if ((hovered && (tab === "music" || canFull())) || (left && staysFull())) {
    updateMusicInPlace();
  } else if (!hovered && hasCard()) {
    if (!state.toast && !focusedInput) syncSize();
  } else if (!hovered) {
    const words = wordsShown();
    // The person's own words had their time: change over, with the right width.
    if (!!words !== hadWords || left || island.classList.contains("mode-lyrics")) {
      hadWords = !!words;
      renderCompact();
      syncSize();
    } else if (words) $("c-text").textContent = words;
  }
}, 500);

$("expanded").addEventListener("click", (e) => {
  // A jump to a line is not reading: keep following the song.
  if (e.target.closest("[data-seek-t]")) readAt = 0;
  const t = e.target.closest("button[data-tab], .mini[data-tab]");
  if (t) {
    tab = t.dataset.tab;
    tabChosen = true;
    if (tab === "news" && !(state.news && state.news.length)) {
      api.action("news-load", state.newsCategory || "ai");
    }
    if (tab === "controls") api.action("pc-refresh");
    renderExpanded();
    syncSize();
    return;
  }
  const nCat = e.target.closest("[data-news]");
  if (nCat) {
    state.newsCategory = nCat.dataset.news;
    state.news = [];
    state.newsStatus = "loading";
    api.action("news-load", nCat.dataset.news);
    renderExpanded();
    return;
  }
  const openUrl = e.target.closest("[data-open-url]");
  if (openUrl && openUrl.dataset.openUrl) {
    api.action("open-url", openUrl.dataset.openUrl);
    return;
  }
  const noticeBtn = e.target.closest("[data-notice]");
  if (noticeBtn) {
    api.action("notice", noticeBtn.dataset.notice);
    return;
  }
  const act = e.target.closest("[data-act]");
  if (act) {
    if (act.dataset.act === "lyrics-full") {
      // Back: the notch in its normal size, though the pointer is still on it.
      // The next click opens the tab the full view was opened from.
      if (isFull()) {
        setFull(false);
        tab = fullFrom;
        hovered = focusedInput = false;
        reading = true;
        playedAt = Date.now();
        render();
        return;
      } else {
        fullFrom = tab;
        tab = "music";
        setFull(true);
      }
      readAt = 0;
      renderExpanded();
      syncSize();
      return;
    }
    if (act.dataset.act === "sync-vocal") {
      api.action("sync-vocal", currentPosition(false));
      return;
    }
    if (act.dataset.act === "close") {
      hovered = focusedInput = false;
      document.activeElement?.blur?.();
      syncSize();
    }
    api.action(act.dataset.act);
    return;
  }
  const syncBtn = e.target.closest("[data-sync]");
  if (syncBtn) {
    api.action("lyrics-offset", Number(syncBtn.dataset.sync));
    return;
  }
  const seekLine = e.target.closest("[data-seek-t]");
  if (seekLine) {
    const targetSec = Math.max(0, Number(seekLine.dataset.seekT) - (Number(state.lyricsOffset) || 0));
    if (state.media) {
      state.media.position = targetSec;
      state.media.updatedAt = Date.now();
    }
    api.action("media-seek", targetSec);
    updateMusicInPlace();
    return;
  }
  const sys = e.target.closest("[data-system]");
  if (sys) {
    sys.disabled = true;
    api.action("system", sys.dataset.system);
    return;
  }
  const ask = e.target.closest("[data-ask]");
  if (ask) api.ask(ask.dataset.ask);
});

$("expanded").addEventListener("input", (e) => {
  if (!e.target.dataset.level) return;
  e.target.style.setProperty("--at", e.target.value + "%");
  e.target.nextElementSibling.textContent = e.target.value + "%";
});

$("expanded").addEventListener("change", (e) => {
  if (e.target.dataset.level) {
    api.action("system", e.target.dataset.level + " " + e.target.value);
  } else if (e.target.id === "m-seek") {
    const sec = Number(e.target.value);
    if (state.media) {
      state.media.position = sec;
      state.media.updatedAt = Date.now();
    }
    api.action("media-seek", sec);
  }
});

$("expanded").addEventListener("submit", (e) => {
  e.preventDefault();
  if (e.target.id === "notch-ask-form") {
    const inp = $("notch-ask-input");
    const val = inp?.value?.trim();
    if (val) {
      inp.value = "";
      api.ask(val);
    }
  }
});

$("expanded").addEventListener("focusin", (e) => {
  if (e.target.tagName === "INPUT" && e.target.type !== "range") {
    focusedInput = true;
    api.action("typing");
    syncSize();
  }
});
$("expanded").addEventListener("focusout", () => {
  setTimeout(() => {
    if (!island.contains(document.activeElement) || document.activeElement.tagName !== "INPUT") {
      focusedInput = false;
      syncSize();
    }
  }, 80);
});

$("toast").addEventListener("click", () => {
  state.toast = null;
  hovered = true;
  tab = "now";
  render();
});

island.addEventListener("mouseenter", () => {
  if (ghost) return;
  api.mouse(true);
  // On the lyrics the wheel scrolls. Only a click opens the notch.
  if (island.classList.contains("mode-lyrics")) {
    reading = true;
    return;
  }
  hovered = true;
  // Someone who keeps the lyrics large wants them, not the Home tab.
  if (full && canFull() && island.classList.contains("mode-compact")) tab = "music";
  if (tab === "controls") api.action("pc-refresh");
  render();
});
island.addEventListener("mouseleave", () => {
  if (resizing) return;
  if (hovered || reading) playedAt = Date.now();
  hovered = reading = false;
  if (!dragging) api.mouse(false);
  syncSize();
});

$("lc-list").addEventListener("wheel", () => (cardReadAt = Date.now()), { passive: true });
document.querySelector(".layer.lyrics").addEventListener("click", (e) => {
  if (justDragged || e.target.closest("#lc-size, #lc-play")) return;
  reading = false;
  hovered = true;
  // Back to the tab and the size the person left. Music, if they chose none.
  if (!tabChosen) tab = "music";
  render();
});
$("lc-play").addEventListener("click", () => api.action("media-toggle"));
// The corner: drag it for any size, click it for the next one.
const grip = $("lc-size");
grip.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  e.stopPropagation();
  grip.setPointerCapture(e.pointerId);
  resizing = { x: e.screenX, y: e.screenY, ...cardSize, moved: false };
});
grip.addEventListener("mousedown", (e) => e.stopPropagation());
grip.addEventListener("pointermove", (e) => {
  if (!resizing) return;
  const dx = e.screenX - resizing.x;
  const dy = e.screenY - resizing.y;
  if (!resizing.moved && Math.hypot(dx, dy) < 4) return;
  resizing.moved = true;
  island.classList.add("resizing");
  // Centred, both sides move. To the right is always wider, also when the
  // notch holds on to the right edge and grows to the left.
  const across = side.h === "center" ? 2 : 1;
  setCardSize(resizing.w + dx * across, resizing.h + dy * (side.v === "bottom" ? -1 : 1));
});
function endResize(e) {
  if (!resizing) return;
  const { moved } = resizing;
  resizing = null;
  island.classList.remove("resizing");
  if (!moved && e.type === "pointerup") {
    const next = [4, 8, 12, 16].find((n) => n * 22 > cardSize.h + 5) || 4;
    setCardSize(cardSize.w, next * 22);
  }
  try {
    localStorage.setItem("lyrics-size", JSON.stringify(cardSize));
  } catch {}
  if (!island.matches(":hover")) {
    reading = false;
    api.mouse(false);
  }
}
grip.addEventListener("pointerup", endResize);
grip.addEventListener("pointercancel", endResize);
let justDragged = false;
island.addEventListener("mousedown", (e) => {
  justDragged = false;
  if (e.button !== 0 || e.target.closest("button, input, label, .bubble, .news-item")) return;
  dragging = { sx: e.screenX, sy: e.screenY, moved: false };
});
window.addEventListener("mousemove", (e) => {
  if (!dragging) return;
  const dx = e.screenX - dragging.sx;
  const dy = e.screenY - dragging.sy;
  if (!dragging.moved && Math.hypot(dx, dy) > 4) {
    dragging.moved = true;
    island.classList.add("dragging");
    api.dragStart();
  }
  if (dragging.moved) {
    api.dragMove(dx, dy, { w: island.offsetWidth, h: island.offsetHeight });
  }
});
window.addEventListener("mouseup", () => {
  if (!dragging) return;
  if (dragging.moved) {
    justDragged = true;
    island.classList.remove("dragging");
    api.dragEnd();
  }
  dragging = null;
  if (!hovered && !reading) api.mouse(false);
});

window.addEventListener("mousemove", (e) => {
  mouseAt = { x: e.clientX, y: e.clientY };
});
// Hold Ctrl over the notch to click what is under it. Shortcuts such as
// Ctrl+V must still work while typing in it.
api.onGhost((down) => {
  if (down) {
    if (ghost || !(hovered || reading) || focusedInput || dragging) return;
    ghost = true;
    hovered = reading = false;
    island.classList.add("ghost");
    api.mouse(false);
    syncSize();
  } else if (ghost) {
    ghost = false;
    island.classList.remove("ghost");
    const box = island.getBoundingClientRect();
    const over =
      mouseAt.x >= box.left &&
      mouseAt.x <= box.right &&
      mouseAt.y >= box.top &&
      mouseAt.y <= box.bottom;
    reading = over && island.classList.contains("mode-lyrics");
    hovered = over && !reading;
    api.mouse(over);
    if (hovered) render();
  }
});

api.onOpen(() => {
  tab = "now";
  focusedInput = true;
  render();
  $("notch-ask-input")?.focus();
});
// Escape, or a click elsewhere, puts the notch away again.
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && focusedInput) api.action("leave");
});
window.addEventListener("blur", () => {
  focusedInput = false;
  document.activeElement?.blur?.();
  if (!hovered && !reading) api.mouse(false);
  syncSize();
});

// The notch holds on to the edge of the screen it was put at. The window moves
// at the same moment, so it hides for that blink instead of jumping.
let side = { h: "center", v: "top" };
api.onSide((next) => {
  if (next.h === side.h && next.v === side.v) return;
  side = next;
  island.style.visibility = "hidden";
  island.dataset.h = side.h;
  island.dataset.v = side.v;
  setTimeout(() => (island.style.visibility = ""), 50);
});

api.onLevel((level) => {
  island.style.setProperty("--glow", String(Math.max(0.15, Math.min(1, level))));
});

api.onLevels?.((arr) => {
  if (!Array.isArray(arr) || !arr.length) return;
  liveLevels = arr;
  lastLevelsAt = Date.now();
  const bass = Number(arr[0]) || 0;
  island.style.setProperty("--glow", String(Math.max(0.15, Math.min(1, bass * 1.15))));
  for (const eq of document.querySelectorAll(".eq")) eq.classList.remove("anim");
  for (const bar of document.querySelectorAll(".eq i[data-bar]")) {
    const i = Number(bar.dataset.bar);
    const v = Math.max(0.16, Math.min(1, arr[i] ?? 0.2));
    bar.style.transform = `scaleY(${v.toFixed(2)})`;
  }
});

function expandedSignature() {
  return JSON.stringify([
    tab,
    state.mode,
    state.userSaid,
    state.reply,
    state.providerLabel,
    state.media?.artKey || "",
    state.media?.playing ? 1 : 0,
    artVersion,
    state.lyrics ? [state.lyrics.length, state.lyrics[0]?.text] : 0,
    state.lyricsOffset,
    state.autoSync,
    state.subtitlesOn,
    state.googleCaptions,
    state.pc,
    state.newsCategory,
    state.news?.map((n) => n.title),
    state.newsStatus,
    state.notice,
    state.mediaStatus,
    state.voiceStatus,
    state.combo,
    state.dashboardVisible ? 1 : 0,
  ]);
}

api.onState((next) => {
  state = { ...state, ...next };
  if ("art" in next) artVersion++;
  if (next.toast && next.toast.at !== lastToastAt) {
    lastToastAt = next.toast.at;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      state.toast = null;
      syncSize();
    }, 4500);
  }
  const sig = expandedSignature();
  const changed = sig !== lastExpandedSig;
  lastExpandedSig = sig;
  render(changed);
  if (!changed && (hovered || staysFull()) && (tab === "music" || canFull())) {
    updateMusicInPlace();
  }
});

try {
  const saved = JSON.parse(localStorage.getItem("lyrics-size"));
  if (saved) setCardSize(saved.w, saved.h);
} catch {}
render();
