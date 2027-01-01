// The live laptop screen: video straight from the laptop, with touch, mouse and keyboard control.
import { h, icon, api, toast, fail, app, onLeave, iconBtn, menuSheet, withPin } from './app.js';
import { jarvisPanel } from './live-jarvis.js';
import { gamePad } from './live-game.js';
import { canListen, keepListening, parseSpeech, LANGS, COMMANDS, EDITS } from './voice.js';

const QUALITIES = [['saver', 'Data saver', '540p, about 0.3 GB an hour'], ['smooth', 'Smooth', '720p, about 1 GB an hour'], ['sharp', 'Sharp', 'Full HD, up to 2.7 GB an hour']];
const PICTURE_WIDTH = { saver: 800, smooth: 1280, sharp: 1920 };
const SHORTCUTS = [
  ['Esc', 'escape'], ['Tab', 'tab'], ['Enter', 'enter'], ['Del', 'delete'], ['←', 'left'], ['↑', 'up'], ['↓', 'down'], ['→', 'right'],
  ['Copy', 'c', 'ctrl'], ['Paste', 'v', 'ctrl'], ['Cut', 'x', 'ctrl'], ['Undo', 'z', 'ctrl'], ['Select all', 'a', 'ctrl'], ['Save', 's', 'ctrl'],
  ['Alt+Tab', 'tab', 'alt'], ['Desktop', 'd', 'win'], ['Close app', 'f4', 'alt'], ['Tasks', 'escape', 'ctrl', 'shift'], ['Search', 's', 'win'], ['Alerts', 'n', 'win'],
  ['Home', 'home'], ['End', 'end'], ['PgUp', 'pageup'], ['PgDn', 'pagedown'], ['F5', 'f5'], ['F11', 'f11'],
];
const PHYSICAL = { Enter: 'enter', Tab: 'tab', Escape: 'escape', Backspace: 'backspace', Delete: 'delete', Insert: 'insert', ArrowLeft: 'left', ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down', Home: 'home', End: 'end', PageUp: 'pageup', PageDown: 'pagedown' };
const PAD = '        '; // so that Backspace always has something to delete
const GESTURES = [
  ['Tap', 'Click'], ['Tap twice', 'Double-click'], ['Hold, or tap with two fingers', 'Right-click'], ['Hold and slide', 'Drag (in mouse mode also: tap, then press and slide)'],
  ['Two fingers up, down or sideways', 'Scroll'], ['Pinch', 'Zoom the picture, or the app (choose it in this menu)'],
  ['Swipe on, one finger sideways', 'Switch apps; keep sliding to choose'], ['Swipe on, one finger up', 'All open windows'], ['Swipe on, one finger down', 'Show the desktop'], ['Swipe on, two fingers sideways', 'Next or previous desktop'],
  ['Three fingers sideways', 'Switch apps, if your phone does not use three fingers itself'], ['Three fingers up', 'All open windows'], ['Three fingers down', 'Show the desktop'], ['Three-finger tap', 'Windows search'],
  ['Four fingers sideways', 'Next or previous desktop'], ['Four-finger tap', 'Notifications'],
];
const SWIPE = 55;
const SWITCH_STEP = 48;
const HOLD_MS = 450;
const MOVED = 10;

const saved = (key, allowed, fallback) => {
  try {
    const v = localStorage.getItem(key);
    return allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
};
const save = (key, v) => {
  try {
    localStorage.setItem(key, v);
  } catch { /* private mode */ }
};

export function viewLive(withJarvis) {
  let alive = true;
  let id = null;
  let pc = null;
  let channel = null;
  let pictures = false; // the slower way, when video cannot connect
  let control = false;
  let locked = false;
  let adminFront = false; // Windows refuses our input while a window that runs as administrator is in front
  let priv = false; // the laptop's own screen is black
  let active = false; // a touch or key since the last sign of life
  let connecting = false;
  let quality = saved('pd-live-quality', QUALITIES.map((q) => q[0]), 'smooth');
  let mode = saved('pd-live-mode', ['touch', 'mouse'], 'touch');
  let pinch = saved('pd-live-pinch', ['picture', 'app'], 'picture');
  let lang = saved('pd-jarvis-lang', LANGS.map((l) => l[0]), 'en-IN');
  const timers = [];

  const video = h('video', { class: 'live-view', playsinline: true, autoplay: true, 'aria-label': 'The laptop screen' });
  video.muted = true;
  const img = h('img', { class: 'live-view', alt: 'The laptop screen', draggable: 'false' });
  img.hidden = true;
  const cursor = h('div', { class: 'live-cursor' });
  const note = h('div', { class: 'live-note', role: 'status', text: 'Connecting…' });
  const keys = h('textarea', { class: 'live-keys', 'aria-label': 'Type on the laptop', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false' });
  const heardBox = h('div', { class: 'live-heard', role: 'status' });
  heardBox.hidden = true;
  const stage = h('div', { class: 'live-stage' }, video, img, cursor, note, heardBox, keys);
  const status = h('span', { class: 'grow ellipsis live-status', text: 'Connecting…' });
  const controlBtn = h('button', { class: 'btn small', type: 'button', 'aria-pressed': 'false', onclick: () => setControl(!control) });
  const dockBtn = (ico, label, onclick) => h('button', { class: 'live-dock-btn', type: 'button', 'aria-pressed': 'false', onclick }, icon(ico), h('span', { text: label }));
  const keyBtn = dockBtn('keyboard', 'Keys', () => (keyRow.hidden ? openKeys() : closeKeys()));
  const modeBtn = dockBtn('touch', 'Touch', () => setMode(mode === 'touch' ? 'mouse' : 'touch'));
  const voiceBtn = dockBtn('mic', 'Voice', () => (dictating ? endVoice(true) : dictate()));
  const jarvisBtn = dockBtn('spark', 'Jarvis', () => showJarvis(!jarvis.open));
  const pointBtn = dockBtn('target', 'Point', () => setPointing(!pointing));
  const soundBtn = dockBtn('mute', 'Sound', () => setSound(!sound));
  const swipeBtn = dockBtn('swap', 'Swipe', () => setSwiping(!swiping));
  const privBtn = dockBtn('hide', 'Private', () => (priv ? endPrivate() : setPrivate(true)));
  const gameBtn = dockBtn('game', 'Game', () => setGame(pad.el.hidden));
  const dock = h('div', { class: 'live-dock' }, jarvisBtn, pointBtn, soundBtn, voiceBtn, modeBtn, swipeBtn, keyBtn, gameBtn, privBtn);
  const bar = h('div', { class: 'live-bar' }, iconBtn('back', 'Back', () => (location.hash = '#/laptop')), status, controlBtn, iconBtn('more', 'More', openMenu));
  const jarvis = jarvisPanel({ onListen: canListen ? () => (hearing && !dictating ? endVoice(true) : hearJarvis()) : null, onMarkDone: () => clearMark(), onClose: () => showJarvis(false), onSize: () => layout() });
  const sticky = new Set();
  const modBtns = ['ctrl', 'alt', 'shift', 'win'].map((m) => {
    const b = h('button', { class: 'live-key mod', type: 'button', 'aria-pressed': 'false', text: m[0].toUpperCase() + m.slice(1), onclick: () => {
      if (!sticky.delete(m)) sticky.add(m);
      paintMods();
    } });
    b.dataset.mod = m;
    return b;
  });
  const keyRow = h('div', { class: 'live-keyrow' }, modBtns, SHORTCUTS.map(([label, k, ...m]) => h('button', { class: 'live-key', type: 'button', text: label, onclick: () => key(k, m) })));
  keyRow.hidden = true;
  // keep the phone keyboard open while the extra keys are pressed
  keyRow.addEventListener('pointerdown', (e) => e.target.closest('button') && document.activeElement === keys && e.preventDefault());
  keyRow.addEventListener('mousedown', (e) => e.preventDefault());
  // while voice typing: fix and move text without stopping the microphone. Held buttons repeat.
  const editBtn = (label, name, ...presses) => {
    let timer = null;
    const run = () => {
      typed = [];
      for (const [k, ...m] of presses) send({ t: 'key', k, m });
    };
    const stop = () => clearTimeout(timer);
    const b = h('button', { class: 'live-key', type: 'button', text: label, 'aria-label': name });
    b.addEventListener('pointerdown', () => {
      run();
      const again = () => {
        run();
        timer = setTimeout(again, 90);
      };
      if (/^(Delete a|Left|Right|Up|Down)/.test(name)) timer = setTimeout(again, 450);
    });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, stop);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    return b;
  };
  const editRow = h('div', { class: 'live-keyrow live-editrow' },
    editBtn('⌫', 'Delete a letter', ['backspace']), editBtn('⌫ word', 'Delete a word', ['backspace', 'ctrl']), editBtn('⌫ line', 'Remove the line', ['home'], ['end', 'shift'], ['delete']),
    editBtn('←', 'Left', ['left']), editBtn('→', 'Right', ['right']), editBtn('« word', 'Left a word', ['left', 'ctrl']), editBtn('word »', 'Right a word', ['right', 'ctrl']),
    editBtn('↑', 'Up', ['up']), editBtn('↓', 'Down', ['down']), editBtn('Select word', 'Select a word', ['left', 'ctrl', 'shift']), editBtn('Select line', 'Select the line', ['home'], ['end', 'shift']),
    editBtn('Cut', 'Cut', ['x', 'ctrl']), editBtn('Copy', 'Copy', ['c', 'ctrl']), editBtn('Paste', 'Paste', ['v', 'ctrl']), editBtn('Undo', 'Undo', ['z', 'ctrl']),
    editBtn('Line start', 'Line start', ['home']), editBtn('Line end', 'Line end', ['end']), editBtn('Enter', 'Enter', ['enter']));
  editRow.hidden = true;
  const audio = h('audio', { autoplay: true });
  const pad = gamePad({ send: (e) => put(e), onClose: () => setGame(false) });
  const ink = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  ink.setAttribute('class', 'live-ink');
  const inkLine = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  ink.append(inkLine);
  stage.append(ink, pad.el);
  const root = h('div', { class: 'live' }, bar, h('div', { class: 'live-main' }, stage, jarvis.el), editRow, keyRow, dock, audio);
  document.getElementById('app').replaceChildren(root);

  const say = (text) => {
    note.textContent = text || '';
    note.hidden = !text;
  };
  const paint = () => {
    controlBtn.textContent = 'Control';
    controlBtn.classList.toggle('primary', control);
    controlBtn.setAttribute('aria-pressed', String(control));
    keyBtn.hidden = modeBtn.hidden = swipeBtn.hidden = gameBtn.hidden = !control;
    privBtn.hidden = !control && !priv;
    privBtn.setAttribute('aria-pressed', String(priv));
    if (!control) {
      setGame(false);
      setSwiping(false);
    }
    voiceBtn.hidden = !control || !canListen;
    modeBtn.replaceChildren(icon(mode === 'touch' ? 'touch' : 'mouse'), h('span', { text: mode === 'touch' ? 'Touch' : 'Mouse' }));
    cursor.hidden = !(control && mode === 'mouse');
    if (!control) {
      closeKeys();
      if (dictating) endVoice();
    }
    layout();
  };
  const paintMods = () => modBtns.forEach((b) => b.setAttribute('aria-pressed', String(sticky.has(b.dataset.mod))));

  // ---------- where the picture is ----------
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let box = { left: 0, top: 0, w: 1, h: 1 };
  const cur = { x: 0.5, y: 0.5 };
  function layout() {
    const W = stage.clientWidth;
    const H = stage.clientHeight;
    const nw = (pictures ? img.naturalWidth : video.videoWidth) || 1920;
    const nh = (pictures ? img.naturalHeight : video.videoHeight) || 1080;
    const s = Math.min(W / nw, H / nh) * zoom;
    const w = nw * s;
    const hh = nh * s;
    const place = (size, room, pan) => (size <= room ? (room - size) / 2 : Math.max(room - size, Math.min(0, (room - size) / 2 + pan)));
    box = { left: place(w, W, panX), top: place(hh, H, panY), w, h: hh };
    // keep the pan within what was really shown, so the next drag starts moving at once
    panX = w <= W ? 0 : box.left - (W - w) / 2;
    panY = hh <= H ? 0 : box.top - (H - hh) / 2;
    if (!placing) placing = requestAnimationFrame(drawPlaces);
  }
  /** Draws at most once per screen refresh, and moves the circle without a new page layout: slow phones fall behind otherwise. */
  let placing = 0;
  let placed = '';
  function drawPlaces() {
    placing = 0;
    const now = [box.left, box.top, box.w, box.h].join();
    if (now !== placed) for (const el of [video, img]) Object.assign(el.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.w}px`, height: `${box.h}px` });
    placed = now;
    cursor.style.transform = `translate3d(${box.left + cur.x * box.w}px, ${box.top + cur.y * box.h}px, 0)`;
  }
  function zoomAt(next, x, y) {
    const at = { x: (x - box.left) / box.w, y: (y - box.top) / box.h };
    zoom = Math.max(1, Math.min(6, next));
    layout();
    panX += x - (box.left + at.x * box.w);
    panY += y - (box.top + at.y * box.h);
    layout();
  }
  const local = (e) => {
    const r = stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const clamp = (n) => Math.max(0, Math.min(1, n));
  const toLaptop = (p) => ({ x: clamp((p.x - box.left) / box.w), y: clamp((p.y - box.top) / box.h) });
  /** Mouse mode while zoomed in: the picture follows the pointer. */
  function follow() {
    const x = box.left + cur.x * box.w;
    const y = box.top + cur.y * box.h;
    const edge = 50;
    if (x < edge) panX += edge - x;
    if (x > stage.clientWidth - edge) panX -= x - (stage.clientWidth - edge);
    if (y < edge) panY += edge - y;
    if (y > stage.clientHeight - edge) panY -= y - (stage.clientHeight - edge);
    layout();
  }

  // ---------- sending touches and keys ----------
  let nextMove = null;
  let nextWheel = null;
  let frameAsked = false;
  let outbox = [];
  let posting = false;
  function put(e) {
    if (!control) return;
    active = true;
    if (channel?.readyState === 'open') return channel.send(JSON.stringify(e));
    outbox.push(e);
    post();
  }
  async function post() {
    if (posting) return;
    posting = true;
    while (outbox.length && alive && control) {
      const events = outbox.splice(0, 100);
      try {
        await api('POST', `/api/live/${id}/input`, { events });
      } catch (e) {
        outbox = [];
        if (e.data?.controlOff) {
          control = false;
          paint();
          toast('Control switched off');
        } else if (!e.data?.liveOver) fail(e);
      }
    }
    outbox = [];
    posting = false;
  }
  const flush = () => {
    frameAsked = false;
    if (nextMove) put(nextMove);
    if (nextWheel && (Math.round(nextWheel.dy) || Math.round(nextWheel.dx))) put(nextWheel);
    nextMove = nextWheel = null;
  };
  const soon = () => {
    if (frameAsked) return;
    frameAsked = true;
    requestAnimationFrame(flush);
  };
  const opensSwitcher = (e) => e.t === 'switch' || (e.t === 'key' && e.k === 'tab' && (e.m?.includes('alt') || e.m?.includes('win')));
  const send = (e) => {
    if (adminFront && !['up', 'switchend'].includes(e.t)) return void showWindows();
    if (priv && opensSwitcher(e)) return void showWindows(); // Windows' own switcher would show on the black laptop screen
    flush(); // moves first, so the click lands where the finger is
    if (e.t === 'click' || e.t === 'down') typed = []; // the cursor is somewhere else now
    put(e);
  };
  const move = (p) => {
    nextMove = { t: 'move', ...p };
    soon();
  };
  const wheel = (p, dx, dy) => {
    nextWheel = { t: 'wheel', ...p, dx: (nextWheel?.dx || 0) + dx, dy: (nextWheel?.dy || 0) + dy };
    soon();
  };
  function key(k, mods = []) {
    send({ t: 'key', k, m: [...new Set([...sticky, ...mods])] });
    sticky.clear();
    paintMods();
  }
  function type(s) {
    if (sticky.size && s.length === 1 && /[a-z0-9\-=,./[\];'`\\ ]/i.test(s)) return key(s === ' ' ? 'space' : s.toLowerCase());
    send({ t: 'text', s });
  }

  // ---------- phone keyboard ----------
  let before = PAD;
  const resetKeys = () => {
    keys.value = before = PAD;
    keys.setSelectionRange(PAD.length, PAD.length);
  };
  function openKeys() {
    keyRow.hidden = false;
    keyBtn.setAttribute('aria-pressed', 'true');
    resetKeys();
    keys.focus({ preventScroll: true });
    layout();
  }
  function closeKeys() {
    keyRow.hidden = true;
    keyBtn.setAttribute('aria-pressed', 'false');
    keys.blur();
    sticky.clear();
    paintMods();
    layout();
  }
  // Phone keyboards rewrite whole words, so compare what was there with what is there now.
  keys.addEventListener('input', (e) => {
    const now = keys.value;
    let same = 0;
    while (same < before.length && same < now.length && before[same] === now[same]) same++;
    for (let i = before.length; i > same; i--) key('backspace');
    const added = now.slice(same);
    before = now;
    for (const part of added.split(/(\n)/)) {
      if (part === '\n') key('enter');
      else if (part) type(part);
    }
    if (!e.isComposing && (now.length < 2 || now.length > 200 || added.includes('\n'))) resetKeys();
  });
  keys.addEventListener('compositionend', () => setTimeout(() => (keys.value.length < 2 || keys.value.length > 200) && resetKeys(), 0));
  function onKey(e) {
    if (!control || e.isComposing || e.key === 'Unidentified') return;
    if (e.target !== keys && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target.tagName)) return;
    const mods = [e.ctrlKey && 'ctrl', e.altKey && 'alt', e.metaKey && 'win'].filter(Boolean);
    const special = PHYSICAL[e.key] || (/^F\d{1,2}$/.test(e.key) ? e.key.toLowerCase() : null);
    if (e.getModifierState?.('AltGraph')) mods.length = 0;
    if (special) key(special, e.shiftKey ? [...mods, 'shift'] : mods);
    else if (mods.length && e.key.length === 1) key(e.key === ' ' ? 'space' : e.key.toLowerCase(), e.shiftKey ? [...mods, 'shift'] : mods);
    else if (e.target !== keys && e.key.length === 1) type(e.key);
    else return;
    e.preventDefault();
  }
  document.addEventListener('keydown', onKey);

  // ---------- voice ----------
  let hearing = null;
  let dictating = false;
  let typed = []; // lengths of what was dictated, for "delete that"
  const showHeard = (text) => {
    heardBox.textContent = text;
    heardBox.hidden = !text;
  };
  function endVoice(keep) {
    const was = hearing;
    hearing = null;
    was?.stop(keep);
    dictating = false;
    voiceBtn.setAttribute('aria-pressed', 'false');
    editRow.hidden = true;
    showHeard('');
    jarvis.hearing(false);
    quietSound();
    layout();
  }
  const ended = (problem) => {
    hearing = null;
    endVoice();
    toast(problem || 'Stopped listening: nothing was said for a while.', !!problem);
  };
  /** Types what is said, sentence after sentence, until it is switched off. */
  function dictate() {
    endVoice();
    window.speechSynthesis?.cancel();
    dictating = true;
    typed = [];
    voiceBtn.setAttribute('aria-pressed', 'true');
    editRow.hidden = false;
    hearing = keepListening({ lang, onInterim: (t) => showHeard(t || 'Listening…'), onText: heard, onEnd: ended });
    quietSound();
    layout();
  }
  function heard(text) {
    for (const a of parseSpeech(text)) {
      if (a.say) {
        const s = `${a.say} `;
        typed.push([...s].length);
        send({ t: 'text', s });
      } else if (a.jarvis) {
        showJarvis(true);
        jarvis.ask(a.jarvis);
      } else if (a.erase) {
        if (!typed.length) send({ t: 'key', k: 'backspace', m: ['ctrl'] });
        else for (let i = typed.pop(); i > 0; i--) send({ t: 'key', k: 'backspace' });
      } else if (a.stop) endVoice();
      else if (a.k) {
        typed = [];
        for (let i = a.n || 1; i > 0; i--) send({ t: 'key', k: a.k, m: a.m || [] });
      }
    }
  }
  /** Keeps listening for Jarvis. A pause of a moment sends what was said; the next words are the next request. */
  function hearJarvis() {
    endVoice();
    window.speechSynthesis?.cancel();
    jarvis.hearing(true, '');
    hearing = keepListening({ lang, gap: 1600, quietMs: 60_000, onInterim: (t) => jarvis.hearing(true, t), onEnd: ended, onText: (text) => {
      if (parseSpeech(text)[0]?.stop) return endVoice();
      jarvis.ask(text);
    } });
    quietSound();
  }
  function showJarvis(on) {
    if (!on && hearing && !dictating) endVoice();
    jarvis.toggle(on);
    jarvisBtn.setAttribute('aria-pressed', String(on));
  }

  // ---------- laptop sound ----------
  let sound = false;
  /** Silent while the phone listens, so it does not hear the laptop's own sound. */
  function quietSound() {
    audio.muted = !!hearing;
  }
  function paintSound() {
    soundBtn.setAttribute('aria-pressed', String(sound));
    soundBtn.replaceChildren(icon(sound ? 'volume' : 'mute'), h('span', { text: 'Sound' }));
  }
  function setSound(on) {
    if (on && channel?.readyState !== 'open') return toast('Sound needs the live video connection.', true);
    sound = on;
    if (channel?.readyState === 'open') channel.send(JSON.stringify({ t: 'sound', on }));
    if (on) audio.play().catch(() => {});
    quietSound();
    paintSound();
  }

  // ---------- game controller ----------
  function setGame(on) {
    pad.toggle(on);
    gameBtn.setAttribute('aria-pressed', String(on));
    if (on) {
      closeKeys();
      setSwiping(false);
      setPointing(false);
    }
  }

  // ---------- point at something and ask Jarvis ----------
  let pointing = false;
  let line = null;
  function setPointing(on) {
    pointing = on;
    line = null;
    inkLine.setAttribute('points', '');
    pointBtn.setAttribute('aria-pressed', String(on));
    if (on) {
      setGame(false);
      setSwiping(false);
      toast('Draw a circle around something on the screen');
    }
  }
  const clearMark = () => id && api('POST', `/api/live/${id}/mark`, { area: null }).catch(() => {});
  function draw(e, p) {
    if (e.type === 'pointerdown') line = { finger: e.pointerId, points: [] };
    if (line?.finger !== e.pointerId) return;
    line.points.push(p);
    inkLine.setAttribute('points', line.points.map((q) => `${q.x},${q.y}`).join(' '));
  }
  async function drawn() {
    const spots = line.points.map(toLaptop);
    setPointing(false);
    const xs = spots.map((s) => s.x);
    const ys = spots.map((s) => s.y);
    let [x, y, w, hh] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    // a tap marks a small area around the finger
    if (w < 0.04) [x, w] = [Math.max(0, Math.min(0.94, x + w / 2 - 0.03)), 0.06];
    if (hh < 0.04) [y, hh] = [Math.max(0, Math.min(0.94, y + hh / 2 - 0.03)), 0.06];
    try {
      await api('POST', `/api/live/${id}/mark`, { area: { x, y, w, h: hh } });
    } catch (e) {
      return fail(e);
    }
    showJarvis(true);
    jarvis.pointed(`Look at my screen. I drew a red box around the thing I mean, about ${Math.round((x + w / 2) * 100)}% from the left and ${Math.round((y + hh / 2) * 100)}% from the top.`);
  }

  // ---------- fingers ----------
  const fingers = new Map();
  let act = null; // null | 'move' | 'hold' | 'drag' | 'two' | 'pinch' | 'scroll' | 'multi' | 'done'
  let holdTimer = null;
  let first = null;
  let pair = null;
  let lastTap = { at: 0, x: 0, y: 0 };
  let multi = null; // three or four fingers: { n, x, y, at, steps, fired }
  let speed = { x: 0, y: 0, at: 0 };
  let gliding = 0;
  // Many phones keep three-finger swipes for themselves. In swipe mode one finger does the same, two do the four-finger ones.
  let swiping = false;
  let told = false;
  function setSwiping(on) {
    swiping = on;
    swipeBtn.setAttribute('aria-pressed', String(on));
    if (!on) return;
    setGame(false);
    setPointing(false);
    toast('Slide sideways: switch apps. Up: all windows. Down: desktop. Tap still clicks.');
  }
  const asSwipe = (n, from) => {
    act = 'multi';
    multi = { n, x: from.x, y: from.y, at: Date.now(), steps: null, fired: false, slid: true };
  };
  const middle = () => {
    const all = [...fingers.values()];
    return { x: all.reduce((s, f) => s + f.x, 0) / all.length, y: all.reduce((s, f) => s + f.y, 0) / all.length };
  };
  const press = (k, ...m) => {
    navigator.vibrate?.(12);
    send({ t: 'key', k, m });
  };
  const scrollBy = (p, dx, dy) => {
    speed = { x: speed.x * 0.4 + dx * 0.6, y: speed.y * 0.4 + dy * 0.6, at: Date.now() };
    wheel(p, dx, dy);
  };
  /** Scrolling runs on a little after the fingers lift, like on a touchpad. */
  function glide(p) {
    if (Date.now() - speed.at > 60 || Math.hypot(speed.x, speed.y) < 12) return;
    let { x, y } = speed;
    const run = ++gliding;
    const step = () => {
      if (run !== gliding || !alive || !control || Math.hypot(x, y) < 2) return;
      wheel(p, x, y);
      x *= 0.94;
      y *= 0.94;
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function swipe() {
    if (multi.fired || multi.lifting || !control) return;
    const m = middle();
    const dx = m.x - multi.x;
    const dy = m.y - multi.y;
    if (multi.n === 3 && (multi.steps != null || (Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(dy)))) {
      multi.steps ??= 0;
      const want = Math.trunc(dx / SWITCH_STEP);
      while (multi.steps !== want) {
        const step = want > multi.steps ? 1 : -1;
        send({ t: 'switch', step });
        multi.steps += step;
        navigator.vibrate?.(8);
      }
    } else if (Math.max(Math.abs(dx), Math.abs(dy)) > SWIPE) {
      multi.fired = true;
      if (Math.abs(dy) > Math.abs(dx)) dy < 0 ? press('tab', 'win') : press('d', 'win');
      else if (multi.n >= 4) press(dx < 0 ? 'right' : 'left', 'ctrl', 'win');
    }
  }
  const spot = (p) => (mode === 'mouse' ? { ...cur } : toLaptop(p));
  const span = () => {
    const [a, b] = [...fingers.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('pointerdown', (e) => {
    if (e.target === keys) return;
    e.preventDefault();
    const p = local(e);
    if (pointing) {
      stage.setPointerCapture(e.pointerId);
      return draw(e, p);
    }
    if (e.pointerType === 'mouse') {
      if (control) send({ t: 'down', b: ['left', 'middle', 'right'][e.button] || 'left', ...toLaptop(p) });
      stage.setPointerCapture(e.pointerId);
      return;
    }
    stage.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, p);
    gliding++;
    clearTimeout(holdTimer);
    if (fingers.size === 1) {
      act = null;
      speed = { x: 0, y: 0, at: 0 };
      first = { ...p, at: Date.now(), again: mode === 'mouse' && Date.now() - lastTap.at < 300 };
      holdTimer = control ? setTimeout(() => {
        act = 'hold';
        navigator.vibrate?.(15);
      }, HOLD_MS) : null;
    } else if (fingers.size === 2) {
      if (act === 'drag') send({ t: 'up', b: 'left', ...spot(first) });
      act = 'two';
      pair = { ...span(), at: Date.now(), zoom };
      pair.start = { ...pair };
    } else {
      if (act === 'drag') send({ t: 'up', b: 'left', ...spot(first) });
      act = 'multi';
      multi = { n: fingers.size, ...middle(), at: multi && act === 'multi' && fingers.size > 3 ? multi.at : Date.now(), steps: null, fired: false };
    }
  });
  stage.addEventListener('pointermove', (e) => {
    const p = local(e);
    if (line) return draw(e, p);
    if (e.pointerType === 'mouse') return control ? move(toLaptop(p)) : undefined;
    const old = fingers.get(e.pointerId);
    if (!old) return;
    fingers.set(e.pointerId, p);
    const dx = p.x - old.x;
    const dy = p.y - old.y;
    if (fingers.size === 1) {
      const far = Math.hypot(p.x - first.x, p.y - first.y) > MOVED;
      if (far && (act === 'hold' || (act == null && first.again))) {
        clearTimeout(holdTimer);
        act = 'drag';
        send({ t: 'down', b: 'left', ...spot(first) });
      } else if (act == null && far) {
        clearTimeout(holdTimer);
        act = 'move';
        if (swiping && control) asSwipe(3, first);
      }
      if (act === 'multi') return swipe();
      if (act !== 'move' && act !== 'drag') return;
      if (control && mode === 'mouse') {
        const fast = Math.min(3, 1 + Math.hypot(dx, dy) / 12);
        cur.x = clamp(cur.x + (dx * fast) / box.w);
        cur.y = clamp(cur.y + (dy * fast) / box.h);
        follow();
        move({ ...cur });
      } else if (act === 'drag') move(toLaptop(p));
      else if (zoom > 1 || !control) {
        panX += dx;
        panY += dy;
        layout();
      } else scrollBy(toLaptop(first), -dx * 3, -dy * 3);
    } else if (act === 'multi') swipe();
    else if (fingers.size === 2 && pair) {
      const now = span();
      if (act === 'two') {
        const across = Math.abs(now.x - pair.start.x);
        if (Math.abs(now.d - pair.start.d) > 24) act = 'pinch';
        else if (swiping && control && across > MOVED && across > Math.abs(now.y - pair.start.y)) return asSwipe(4, pair.start);
        else if (Math.hypot(now.x - pair.start.x, now.y - pair.start.y) > MOVED) act = control ? 'scroll' : 'pinch';
      }
      if (act === 'pinch' && control && pinch === 'app') {
        pair.sum = (pair.sum || 0) + (now.d - pair.d) * 4;
        if (Math.abs(pair.sum) >= 120) {
          send({ t: 'zoom', dy: Math.sign(pair.sum) * 120, ...spot(now) });
          pair.sum -= Math.sign(pair.sum) * 120;
        }
      } else if (act === 'pinch') {
        panX += now.x - pair.x;
        panY += now.y - pair.y;
        layout();
        zoomAt(pair.zoom * (now.d / pair.start.d), now.x, now.y);
      } else if (act === 'scroll') scrollBy(spot(now), -(now.x - pair.x) * 3, -(now.y - pair.y) * 3);
      Object.assign(pair, now);
    }
  });
  function lift(e, cancelled) {
    if (line) {
      if (line.finger === e.pointerId) cancelled ? setPointing(false) : drawn();
      return;
    }
    if (e.pointerType === 'mouse') {
      if (control) send({ t: 'up', b: ['left', 'middle', 'right'][e.button] || 'left', ...toLaptop(local(e)) });
      return;
    }
    if (!fingers.has(e.pointerId)) return;
    const p = fingers.get(e.pointerId);
    fingers.delete(e.pointerId);
    clearTimeout(holdTimer);
    if (act === 'drag') send({ t: 'up', b: 'left', ...(mode === 'mouse' ? cur : toLaptop(p)) });
    else if (act === 'multi') {
      multi.lifting = true;
      if (fingers.size) return; // wait for the last finger
      if (multi.steps != null) send({ t: 'switchend' });
      if (cancelled && !multi.slid && control && !told) {
        told = true;
        toast('Your phone uses that gesture itself. Press Swipe and use one finger instead.');
      } else if (multi.steps == null && !multi.slid && !cancelled && !multi.fired && control && Date.now() - multi.at < 400) multi.n === 3 ? press('s', 'win') : press('n', 'win');
      multi = null;
      act = null;
      return;
    } else if (cancelled) { /* the phone took the gesture away */ } else if (act === 'hold') send({ t: 'click', b: 'right', ...spot(first) });
    else if (act === 'two' && Date.now() - pair.at < 400) send({ t: 'click', b: 'right', ...spot(pair.start) });
    else if (act == null) {
      if (!control) toast('View only. Press Control to click and type.');
      else {
        // a second quick tap lands exactly on the first, so it counts as a double-click
        const again = Date.now() - lastTap.at < 400 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 28;
        const at = again ? lastTap : first;
        lastTap = { at: Date.now(), x: at.x, y: at.y };
        send({ t: 'click', b: 'left', ...spot(at) });
      }
    }
    if (!cancelled && control && (act === 'scroll' || (act === 'move' && mode === 'touch' && zoom === 1))) glide(spot(act === 'scroll' ? pair : first));
    act = fingers.size ? 'done' : null;
  }
  stage.addEventListener('pointerup', (e) => lift(e, false));
  stage.addEventListener('pointercancel', (e) => lift(e, true));
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.ctrlKey || !control) {
      const p = local(e);
      zoomAt(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), p.x, p.y);
    } else wheel(toLaptop(local(e)), e.deltaX, e.deltaY);
  }, { passive: false });

  // ---------- control, menu ----------
  function setMode(m) {
    mode = m;
    save('pd-live-mode', m);
    toast(m === 'mouse' ? 'Mouse: slide to move the pointer, tap to click' : 'Touch: tap where you want to click');
    paint();
  }
  async function setControl(on) {
    if (!id) return;
    controlBtn.disabled = true;
    try {
      const r = await withPin('Type your PIN to control the laptop', 'Control switches off after 10 minutes without a touch.', (pin) => api('POST', `/api/live/${id}/control`, { on, pin }));
      if (r) {
        control = r.control;
        if (control) toast(mode === 'mouse' ? 'Slide to move the pointer, tap to click' : 'Tap to click, hold for right-click, two fingers to scroll');
      }
    } catch (e) {
      if (e.data?.pinMissing) {
        toast('Set a PIN first. Then control works.', true);
        location.hash = '#/security';
      } else fail(e);
    } finally {
      controlBtn.disabled = false;
      paint();
    }
  }
  // ---------- open windows, listed on the phone ----------
  let listing = false;
  async function showWindows() {
    if (listing || !id) return;
    listing = true;
    try {
      const { windows } = await api('POST', `/api/live/${id}/windows`, {});
      if (!alive) return;
      if (!windows.length) return toast('No open windows');
      menuSheet(adminFront ? 'Choose another window' : 'Open windows', windows.map((w) => ({ ico: w.front ? 'check' : 'laptop', title: w.title, sub: w.admin ? 'Runs as administrator: you can only watch it' : w.front ? 'In front now' : w.small ? 'Minimised' : undefined, run: () => api('POST', `/api/live/${id}/windows`, { win: w.id }).catch(fail) })));
    } catch (e) {
      fail(e);
    } finally {
      setTimeout(() => (listing = false), 600); // one swipe asks many times
    }
  }

  // ---------- private: black for people at the laptop, normal on the phone ----------
  async function setPrivate(on, lock = false) {
    if (!control) await setControl(true);
    if (!control || !id) return;
    privBtn.disabled = true;
    try {
      const r = await api('POST', `/api/live/${id}/private`, { on, lock });
      priv = r.private;
      toast(priv ? 'The laptop screen is black and its keyboard and mouse are off. Only you can see and use it.' : lock ? 'The laptop is locked' : 'Everyone can see the laptop screen again');
    } catch (e) {
      fail(e);
    } finally {
      privBtn.disabled = false;
      paint();
    }
  }
  function endPrivate() {
    menuSheet('Private screen is on', [
      { ico: 'lock', title: 'Lock the laptop', sub: 'You then need to sign in at the laptop before the phone works again', run: () => setPrivate(false, true) },
      { ico: 'laptop', title: 'Show the laptop screen', sub: 'Unlocked: anyone near it can see and use it', run: () => setPrivate(false) },
    ]);
  }
  function openMenu() {
    menuSheet('Live screen', [
      control ? { ico: 'laptop', title: 'Open windows', sub: 'Switch to another window', run: () => showWindows() } : null,
      ...QUALITIES.map(([q, title, sub]) => ({ ico: q === quality ? 'check' : 'film', title, sub, run: () => setQuality(q) })),
      { ico: 'touch', title: 'Gestures', sub: 'Everything the touchpad can do', run: () => sheet('Gestures', GESTURES) },
      canListen ? { ico: 'mic', title: 'Voice commands', sub: 'What to say while voice typing', run: () => sheet('Voice commands', [['“Jarvis, …”', 'Asks Jarvis instead of typing'], ...EDITS.map(([p, t]) => [`“${p}”`, t]), ...COMMANDS.map(([p, a]) => [`“${p[0]}”`, a.erase ? 'Removes what you said last' : a.stop ? 'Stops voice typing' : [...(a.m || []), a.k].map((k) => k[0].toUpperCase() + k.slice(1)).join(' + ')])]) } : null,
      canListen ? { ico: 'chat', title: 'Language I speak', sub: LANGS.find(([v]) => v === lang)[1], run: () => menuSheet('Language I speak', LANGS.map(([v, t]) => ({ ico: v === lang ? 'check' : 'chat', title: t, run: () => {
        lang = v;
        save('pd-jarvis-lang', v);
        if (dictating) dictate();
      } }))) } : null,
      { ico: 'search', title: pinch === 'picture' ? 'Pinch: zooms the picture' : 'Pinch: zooms the app', sub: 'Tap to change', run: () => {
        pinch = pinch === 'picture' ? 'app' : 'picture';
        save('pd-live-pinch', pinch);
        toast(pinch === 'app' ? 'Pinch now zooms the app on the laptop' : 'Pinch now zooms the picture');
      } },
      { ico: 'expand', title: document.fullscreenElement ? 'Leave full screen' : 'Full screen', sub: 'Sideways, without the browser bars', run: fullScreen },
      zoom > 1 ? { ico: 'search', title: 'Show the whole screen', run: () => { zoom = 1; panX = panY = 0; layout(); } } : null,
      { ico: 'refresh', title: 'Reconnect', run: () => connect() },
      { ico: 'image', title: 'Simple pictures', sub: 'The old view: one picture every few seconds', run: () => (location.hash = '#/screen/pictures') },
    ]);
  }
  const sheet = (title, rows) => menuSheet(title, rows.map(([t, sub]) => ({ title: t, sub, run: () => {} })));
  function setQuality(q) {
    quality = q;
    save('pd-live-quality', q);
    if (channel?.readyState === 'open') channel.send(JSON.stringify({ t: 'quality', q }));
  }
  async function fullScreen() {
    try {
      if (document.fullscreenElement) return await document.exitFullscreen();
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      await screen.orientation?.lock?.('landscape');
    } catch { /* this browser cannot */ }
  }

  // ---------- connection ----------
  function closeVideo() {
    const old = pc;
    pc = null;
    channel = null;
    old?.close();
  }
  async function connect() {
    if (connecting || !alive) return;
    connecting = true;
    closeVideo();
    pictures = false;
    id = null;
    control = false;
    adminFront = false;
    say('Connecting…');
    paint();
    try {
      const open = () => api('POST', '/api/live/start', { quality });
      const r = await withPin('Type your PIN to see the screen', null, async (pin) => {
        if (pin) await api('POST', '/api/screen/start', { pin });
        return open();
      });
      if (!r) return say('Not started. Choose More, then Reconnect.');
      if (!alive) return void api('POST', `/api/live/${r.id}/stop`).catch(() => {});
      id = r.id;
      setLocked(r.locked);
      priv = r.private;
      paint();
      const mine = id;
      if (!('RTCPeerConnection' in window) || !(await openVideo().catch(() => false))) {
        if (alive && id === mine) showPictures();
      }
    } catch (e) {
      if (!alive) return;
      say(e.message);
      status.textContent = 'Not connected';
    } finally {
      connecting = false;
    }
  }
  /** Resolves true once video is really playing, false when it could not connect. */
  async function openVideo() {
    const peer = new RTCPeerConnection();
    pc = peer;
    const tr = peer.addTransceiver('video', { direction: 'recvonly' });
    const codecs = RTCRtpReceiver.getCapabilities?.('video')?.codecs;
    if (codecs && tr.setCodecPreferences) {
      const rank = (c) => (/h264/i.test(c.mimeType) ? 0 : /vp8/i.test(c.mimeType) ? 1 : 2);
      tr.setCodecPreferences([...codecs].sort((a, b) => rank(a) - rank(b)));
    }
    if ('jitterBufferTarget' in tr.receiver) tr.receiver.jitterBufferTarget = 0; // show each picture at once
    else if ('playoutDelayHint' in tr.receiver) tr.receiver.playoutDelayHint = 0;
    const at = peer.addTransceiver('audio', { direction: 'recvonly' });
    const ch = peer.createDataChannel('control');
    ch.onopen = () => {
      if (peer !== pc) return;
      channel = ch;
      if (sound) setSound(true); // after a reconnect
    };
    ch.onclose = () => channel === ch && (channel = null);
    ch.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.t === 'pong' && peer === pc) return ponged(m.n);
      if (m.t === 'nosound' && sound) {
        setSound(false);
        toast('The laptop has no sound to send.', true);
      }
      if (m.t !== 'state' || peer !== pc) return;
      setLocked(m.locked);
      if (adminFront !== !!m.admin) {
        adminFront = !!m.admin;
        if (adminFront) toast('The window in front runs as administrator, so Windows ignores the phone there. Tap to choose another window.', true);
      }
      if (control !== m.control) {
        control = m.control;
        if (!control) toast('Control switched off');
        paint();
      }
    };
    peer.ontrack = (e) => {
      if (e.transceiver === at || e.track.kind === 'audio') return void (audio.srcObject = new MediaStream([e.track]));
      video.srcObject = new MediaStream([e.track]);
      video.play().catch(() => {});
    };
    await peer.setLocalDescription(await peer.createOffer());
    await new Promise((done) => {
      if (peer.iceGatheringState === 'complete') return done();
      setTimeout(done, 1500);
      peer.addEventListener('icegatheringstatechange', () => peer.iceGatheringState === 'complete' && done());
    });
    const { sdp } = await api('POST', `/api/live/${id}/offer`, {
      sdp: peer.localDescription.sdp.replace(/useinbandfec=1/g, 'useinbandfec=1;stereo=1;maxaveragebitrate=96000'), // music in stereo
    });
    if (peer !== pc) return false;
    await peer.setRemoteDescription({ type: 'answer', sdp });
    const ok = await new Promise((done) => {
      const t = setTimeout(() => done(false), 9000);
      const check = () => {
        if (peer !== pc || peer.connectionState === 'failed') return clearTimeout(t), done(false);
        if (video.videoWidth) return clearTimeout(t), done(true);
        setTimeout(check, 100);
      };
      check();
    });
    if (!ok) return false;
    img.hidden = true;
    video.hidden = false;
    if (!locked) say('');
    layout();
    let lost = null;
    peer.onconnectionstatechange = () => {
      clearTimeout(lost);
      if (peer !== pc || peer.connectionState === 'connected') return;
      status.textContent = 'Reconnecting…';
      lost = setTimeout(() => peer === pc && connect(), peer.connectionState === 'failed' ? 0 : 5000);
    };
    return true;
  }
  function showPictures() {
    closeVideo();
    sound = false;
    paintSound();
    pictures = true;
    video.hidden = true;
    img.hidden = false;
    const mine = id;
    let shown = 0;
    let url = null;
    let got = [];
    const loop = async () => {
      while (alive && pictures && id === mine) {
        try {
          if (document.visibilityState !== 'visible') {
            await new Promise((r) => setTimeout(r, 1000));
            continue;
          }
          const r = await fetch(`/api/live/${mine}/frame?after=${shown}&w=${PICTURE_WIDTH[quality]}`, { credentials: 'same-origin', headers: { 'x-pd-auto': '1' } });
          if (r.status === 204) continue;
          if (!r.ok) throw new Error(String(r.status));
          const n = Number(r.headers.get('x-frame'));
          const blob = await r.blob();
          if (n <= shown || !alive || id !== mine) continue;
          shown = n;
          const next = URL.createObjectURL(blob);
          img.src = next;
          if (url) URL.revokeObjectURL(url);
          url = next;
          got = [...got.filter((t) => Date.now() - t < 3000), Date.now()];
          status.textContent = `Pictures · ${Math.max(1, Math.round(got.length / 3))} a second`;
          if (!locked) say('');
        } catch {
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    };
    for (let i = 0; i < 3; i++) setTimeout(loop, i * 70); // three at once, so a slow connection still looks smooth
  }
  function setLocked(on) {
    locked = on;
    if (on) {
      priv = false;
      paint();
      say('Windows is locked. Unlock it on the laptop. Next time use Private in place of locking.');
    }
    else if (note.textContent.startsWith('Windows is locked')) say('');
  }

  async function beat() {
    if (!id || connecting) return;
    const mine = id;
    const was = active;
    active = false;
    try {
      const r = await api('POST', `/api/live/${mine}/beat`, { active: was }, { auto: !was });
      if (id === mine && priv !== r.private) {
        priv = r.private;
        paint();
      }
      if (id === mine && control && !r.control) {
        control = false;
        toast('Control switched off');
        paint();
      }
    } catch (e) {
      if (!alive || id !== mine || !e.data?.liveOver) return;
      // closed while the phone was away, or opened on another device
      closeVideo();
      pictures = false;
      id = null;
      control = false;
      paint();
      status.textContent = 'Closed';
      say('The live screen was closed. Choose More, then Reconnect.');
    }
  }
  timers.push(setInterval(beat, 5000));
  // How long things wait on the way from the laptop. It uses this to send less before the picture falls behind.
  let pings = new Map();
  let trips = [];
  let pingNo = 0;
  let pinged = null; // the channel these numbers belong to
  timers.push(setInterval(() => {
    if (channel?.readyState !== 'open' || document.hidden) return;
    if (pinged !== channel) {
      pinged = channel;
      pings = new Map();
      trips = [];
    }
    const now = performance.now();
    const waiting = pings.size ? now - pings.values().next().value : 0;
    const base = trips.length ? Math.min(...trips) : null;
    pings.set(++pingNo, now);
    channel.send(JSON.stringify({ t: 'ping', n: pingNo, ...(base != null && { base: Math.round(base), lag: Math.round(Math.max(0, Math.max(trips.at(-1), waiting) - base)) }) }));
  }, 300));
  function ponged(n) {
    const at = pings.get(n);
    if (at == null) return;
    for (const k of pings.keys()) if (k <= n) pings.delete(k);
    trips.push(performance.now() - at);
    if (trips.length > 200) trips.shift(); // the last minute
  }
  let lastFrames = null;
  timers.push(setInterval(async () => {
    const peer = pc;
    if (!peer || peer.connectionState !== 'connected') return;
    let rtt = null;
    let count = null;
    for (const r of (await peer.getStats()).values()) {
      if (r.type === 'candidate-pair' && r.nominated && r.currentRoundTripTime != null) rtt = Math.round(r.currentRoundTripTime * 1000);
      if (r.type === 'inbound-rtp' && r.kind === 'video') count = { n: r.framesDecoded || 0, at: r.timestamp };
    }
    if (peer !== pc) return;
    const fps = count && lastFrames && count.at > lastFrames.at ? Math.max(0, Math.round(((count.n - lastFrames.n) * 1000) / (count.at - lastFrames.at))) : null;
    lastFrames = count;
    status.textContent = [fps == null ? 'Live' : `${fps} fps`, rtt == null ? null : `${rtt} ms`].filter(Boolean).join(' · ');
  }, 2000));

  // ---------- size of the page, with and without the phone keyboard ----------
  const vv = window.visualViewport;
  const fit = () => {
    root.style.height = `${Math.round(vv?.height || window.innerHeight)}px`;
    root.style.top = `${Math.round(vv?.offsetTop || 0)}px`;
    layout();
  };
  vv?.addEventListener('resize', fit);
  vv?.addEventListener('scroll', fit);
  window.addEventListener('resize', fit);
  video.addEventListener('resize', layout);
  img.addEventListener('load', layout);
  const back = () => document.visibilityState === 'visible' && beat();
  document.addEventListener('visibilitychange', back);

  onLeave(() => {
    alive = false;
    endVoice();
    jarvis.end();
    pad.end();
    if (priv) toast('The laptop stays black and awake. Open Screen to go on.');
    audio.srcObject = null;
    timers.forEach(clearInterval);
    clearTimeout(holdTimer);
    closeVideo();
    if (id) api('POST', `/api/live/${id}/stop`).catch(() => {});
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', back);
    window.removeEventListener('resize', fit);
    vv?.removeEventListener('resize', fit);
    vv?.removeEventListener('scroll', fit);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  });
  paint();
  if (withJarvis) showJarvis(true);
  fit();
  connect();
}
