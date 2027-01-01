// Home, search, today and the look of the app. Imports from app.js are only used inside functions.
import { h, icon, fill, api, qs, ago, toast, fail, app, onLeave, shell, row, list, section, empty, iconBtn, tileBtn, enc, chip, withPin, loadPrompts, TABS, tabOrder } from './app.js';
import { runRoutine } from './routines.js';
import { backupCard } from './backup.js';

const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };

/** Everything that can be a button on Home or a search result. `also`: other words people type for it. */
const ACTIONS = [
  { id: 'screen', ico: 'laptop', label: 'Live screen', also: 'remote desktop control view', href: '#/screen' },
  { id: 'new', ico: 'plus', label: 'New chat', also: 'claude ask start', href: '#/new' },
  { id: 'jarvis', ico: 'mic', label: 'Jarvis', also: 'voice assistant ask', href: '#/jarvis' },
  { id: 'music', ico: 'music', label: 'Music', also: 'song lyrics play pause', href: '#/jarvis/music' },
  { id: 'clip', ico: 'clipboard', label: 'Clipboard', also: 'copy paste', href: '#/clip' },
  { id: 'send', ico: 'upload', label: 'Send', also: 'file link note to laptop share', href: '#/send' },
  { id: 'lock', ico: 'lock', label: 'Lock', also: 'laptop windows screen', power: 'lock' },
  { id: 'find', ico: 'pin', label: 'Find', also: 'laptop alarm where lost ring', href: '#/find' },
  { id: 'jarvis-screen', ico: 'target', label: 'Jarvis live', also: 'screen with jarvis', href: '#/screen/jarvis' },
  { id: 'controls', ico: 'volume', label: 'Controls', also: 'volume brightness wifi bluetooth', href: '#/jarvis/pc' },
  { id: 'files', ico: 'folder', label: 'Files', also: 'browse folders download', href: '#/files' },
  { id: 'projects', ico: 'code', label: 'Projects', also: 'git npm run command terminal', href: '#/p' },
  { id: 'photos', ico: 'image', label: 'Photos', also: 'pictures videos gallery', href: '#/gallery' },
  { id: 'backup', ico: 'camera', label: 'Photo backup', also: 'pictures camera copy phone', href: '#/backup' },
  { id: 'routines', ico: 'bolt', label: 'Routines', also: 'schedule automatic steps', href: '#/routines' },
  { id: 'today', ico: 'news', label: 'Today', also: 'daily summary changed', href: '#/today' },
  { id: 'pc', ico: 'chat', label: 'From PC', also: 'laptop chats claude continue', href: '#/pc' },
  { id: 'usage', ico: 'chart', label: 'Usage', also: 'claude limit', href: '#/usage' },
  { id: 'travel', ico: 'suitcase', label: 'Travel mode', also: 'lid closed bag', href: '#/travel' },
  { id: 'sleep', ico: 'moon', label: 'Sleep', also: 'laptop suspend', power: 'sleep' },
  { id: 'alerts', ico: 'bell', label: 'Alerts', also: 'notifications battery heat', href: '#/alerts' },
  { id: 'security', ico: 'shield', label: 'Security', also: 'pin lock panic', href: '#/security' },
  { id: 'activity', ico: 'clock', label: 'Activity', also: 'log history', href: '#/activity' },
  { id: 'look', ico: 'sun', label: 'Look', also: 'theme dark light colour tabs', href: '#/look' },
];
const FIRST = ['screen', 'new', 'jarvis', 'clip', 'send', 'music', 'find', 'lock'];
const byId = (id) => ACTIONS.find((a) => a.id === id);
function favourites() {
  let ids;
  try { ids = JSON.parse(store('pd-fav')); } catch { /* broken: use the first ones */ }
  return (Array.isArray(ids) ? ids : FIRST).map(byId).filter(Boolean);
}
async function power(action) {
  if (action === 'sleep' && !confirm('Put the laptop to sleep? You cannot wake it from the phone. Claude stops until the lid is opened.')) return;
  try {
    const r = await withPin(`Type your PIN to ${action}`, null, (pin) => api('POST', '/api/power', { action, pin }));
    if (r) toast(r.message);
  } catch (e) { fail(e); }
}
const opens = (a) => (a.href ? { href: a.href } : { onclick: () => power(a.power) });
const chatRow = (s) => h('a', { class: 'item chat-item', href: `#/s/${s.id}` }, h('span', { class: 'grow' },
  h('span', { class: 'row' }, h('span', { class: 'row-title grow ellipsis', text: s.title }), chip(s.state)),
  h('span', { class: 'row-sub ellipsis', text: `${s.rel ? s.rel.split('/').pop() : s.rootName} · ${ago(s.updatedAt)}` })));

// ---------- Home ----------
export function viewHome() {
  const stats = h('div', { class: 'stats home-stats' });
  const chats = h('div');
  const favs = h('div', { class: 'quick-grid home-grid' });
  const routines = h('div');
  shell({
    title: 'Home',
    actions: iconBtn('sliders', 'Look and tabs', () => (location.hash = '#/look')),
    body: [
      h('a', { class: 'search-link', href: '#/search' }, icon('search'), 'Search files, chats and actions'),
      stats,
      chats,
      section('Favourites', h('a', { class: 'side-link', href: '#/favourites', text: 'Edit' })),
      favs,
      routines,
      backupCard(),
      list(row({ ico: 'news', title: 'Today', sub: 'What Claude did and what changed', href: '#/today' }),
        row({ ico: 'camera', title: 'Photo backup', sub: 'Copy this phone’s photos to the laptop', href: '#/backup' })),
    ],
  });
  fill(favs, favourites().map((a) => tileBtn({ ico: a.ico, label: a.label, ...opens(a) })));

  let laptop = null;
  let home = null;
  const drawStats = () => {
    const stat = (label, value, href, pct, bad) => h('a', { class: 'stat', href }, h('div', { class: 'l', text: label }), h('div', { class: 'v ellipsis', text: value }),
      pct == null ? null : h('div', { class: 'meter' }, h('div', { class: `fill${bad ? ' bad' : ''}`, style: `width:${Math.max(0, Math.min(100, pct))}%` })));
    const b = laptop?.battery;
    const m = laptop?.memory;
    const busy = app.sessions.filter((s) => s.state === 'working' || s.state === 'starting').length;
    fill(stats,
      stat(b?.pluggedIn ? 'Battery · charging' : 'Battery', b ? `${b.percent}%` : '—', '#/laptop', b?.percent, b && !b.pluggedIn && b.percent <= 20),
      stat('Memory used', m ? `${Math.round((1 - m.freeMb / m.totalMb) * 100)}%` : '—', '#/laptop', m ? (1 - m.freeMb / m.totalMb) * 100 : null, m && m.freeMb / m.totalMb < 0.08),
      stat('Claude', busy ? `${busy} working` : 'Resting', '#/claude'),
      stat('Jarvis', !home ? '—' : home.jarvis.awake ? 'Awake' : home.jarvis.canStart ? 'Asleep' : 'Not open', '#/jarvis'));
  };
  const drawChats = () => {
    drawStats();
    const waiting = app.sessions.filter((s) => s.pendingCount);
    const live = app.sessions.filter((s) => !s.pendingCount && (s.state === 'working' || s.state === 'starting')).slice(0, 3);
    fill(chats, waiting.length ? [section('Needs your answer'), list(waiting.map(chatRow))] : null, live.length ? [section('Working now'), list(live.map(chatRow))] : null);
  };
  const loadStatus = () => api('GET', '/api/status', undefined, { auto: true }).then((s) => { laptop = s; drawStats(); }).catch(() => {});
  const load = () => api('GET', '/api/home', undefined, { auto: true }).then((r) => {
    home = r;
    drawStats();
    fill(routines, section('Routines', h('a', { class: 'side-link', href: '#/routines', text: 'All' })),
      r.routines.length ? h('div', { class: 'chips' }, r.routines.slice(0, 8).map((x) => h('button', { class: `chip-link${x.run?.state === 'running' ? ' on' : ''}`, type: 'button', icon: 'play', text: x.name, onclick: () => runRoutine(x).then(load) })))
        : list(row({ ico: 'bolt', title: 'Make a routine', sub: 'Several steps with one tap, or at a set time', href: '#/routines/new' })));
  }).catch(() => {});
  drawChats();
  load();
  loadStatus();
  const seen = () => document.visibilityState === 'visible';
  const timers = [setInterval(() => seen() && load(), 10_000), setInterval(() => seen() && loadStatus(), 60_000)];
  addEventListener('pd-sessions', drawChats);
  onLeave(() => {
    timers.forEach(clearInterval);
    removeEventListener('pd-sessions', drawChats);
  });
}

export function viewFavourites() {
  const picked = new Set(favourites().map((a) => a.id));
  const box = h('div');
  shell({ title: 'Favourites', back: '#/home', body: [h('p', { class: 'lede', text: 'Tap to add or remove. They show on Home in the order you add them.' }), box] });
  const draw = () => fill(box, h('div', { class: 'quick-grid' }, ACTIONS.map((a) => tileBtn({ ico: a.ico, label: a.label, on: picked.has(a.id), onclick: () => {
    if (!picked.delete(a.id)) picked.add(a.id);
    store('pd-fav', JSON.stringify([...picked]));
    draw();
  } }))));
  draw();
}

// ---------- Search ----------
export function viewSearch(params) {
  const input = h('input', { type: 'search', placeholder: 'Files, chats, projects, actions', 'aria-label': 'Search', enterkeyhint: 'search', autocomplete: 'off', maxlength: 100, value: params.get('q') || '' });
  const out = h('div', { 'aria-live': 'polite' });
  shell({ title: 'Search', back: '#/home', body: [input, out] });
  let extra = [];
  let asked = 0;
  let timer = null;
  let found = null;
  let state = '';
  Promise.all([api('GET', '/api/routines', undefined, { auto: true }).then((r) => r.routines).catch(() => []), loadPrompts()]).then(([rs, ps]) => {
    extra = [
      ...rs.map((r) => ({ ico: 'play', label: r.name, sub: 'Run this routine', onclick: () => runRoutine(r) })),
      ...ps.map((p) => ({ ico: 'spark', label: p.name, sub: 'Saved prompt', href: `#/new?${qs({ prompt: p.text, ...(p.rootId != null ? { root: p.rootId, path: p.rel } : {}) })}` })),
    ];
    if (input.value.trim()) draw();
  });
  const draw = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return fill(out, empty('search', 'Find anything', 'Part of a name is enough. Try “report pdf” or “lock”.'));
    const hit = (t) => words.every((w) => t.toLowerCase().includes(w));
    const acts = [...ACTIONS.filter((a) => hit(`${a.label} ${a.also}`)).map((a) => ({ ico: a.ico, label: a.label, ...opens(a) })), ...extra.filter((e) => hit(e.label))].slice(0, 6);
    const f = found || { files: [], projects: [], chats: [] };
    const group = (name, rows) => (rows.length ? [section(name), list(rows)] : null);
    const none = !acts.length && !f.files.length && !f.projects.length && !f.chats.length;
    fill(out,
      group('Actions', acts.map((a) => row({ ico: a.ico, title: a.label, sub: a.sub, href: a.href, onclick: a.onclick }))),
      group('Projects', f.projects.map((p) => row({ ico: 'code', title: p.name, href: `#/p/${p.root}/${enc(p.path)}` }))),
      group('Chats', f.chats.map((c) => row({ ico: 'spark', title: c.title, sub: `${c.sub} · ${ago(c.at)}`, href: c.url }))),
      group('Files', f.files.map((x) => row({ ico: x.dir ? 'folder' : 'file', tone: x.dir ? 'accent' : null, title: x.name, sub: [app.me.roots[x.root]?.name, ...x.path.split('/').slice(0, -1)].join(' / '), href: `#/${x.dir ? 'files' : 'view'}/${x.root}/${enc(x.path)}` }))),
      state ? h('div', { class: 'small muted pad', text: state }) : none ? empty('search', 'Nothing found', 'Check the spelling, or try fewer words.') : null);
  };
  async function ask() {
    const mine = ++asked;
    const q = input.value.trim();
    history.replaceState(null, '', q ? `#/search?${qs({ q })}` : '#/search'); // so Back returns to these results
    try {
      const r = await api('GET', `/api/search?${qs({ q })}`, undefined, { auto: true });
      if (mine !== asked) return;
      found = r;
      state = r.more ? 'Still looking through your folders…' : '';
      if (r.more) timer = setTimeout(ask, 1200);
    } catch (e) {
      if (mine !== asked) return;
      state = e.message;
    }
    draw();
  }
  input.addEventListener('input', () => {
    clearTimeout(timer);
    asked++;
    state = input.value.trim() ? 'Searching…' : '';
    if (!input.value.trim()) found = null;
    draw();
    timer = setTimeout(ask, 250);
  });
  onLeave(() => {
    clearTimeout(timer);
    asked++;
  });
  draw();
  ask();
  setTimeout(() => input.focus(), 50);
}

// ---------- Today ----------
export async function viewToday() {
  const box = h('div', {}, h('div', { class: 'small muted pad', text: 'Looking at today’s work…' }));
  shell({ title: 'Today', back: '#/home', body: box });
  let t;
  try {
    t = await api('GET', '/api/today');
  } catch (e) {
    return fill(box, h('div', { class: 'card', text: e.message }));
  }
  const n = (c, one) => `${c} ${one}${c === 1 ? '' : 's'}`;
  const LABEL = { working: 'Working', starting: 'Working', waiting: 'Needs you', error: 'Stopped with an error', laptop: 'On the laptop' };
  const save = async (patch) => { try { await api('PUT', '/api/today', patch); toast('Saved'); } catch (e) { fail(e); } };
  const time = h('input', { type: 'time', value: t.settings.time, 'aria-label': 'Time of the summary', onchange: (e) => e.target.value && save({ time: e.target.value }) });
  const extras = [t.commands ? n(t.commands, 'command') : null, t.routines ? `${n(t.routines, 'routine')} finished` : null].filter(Boolean);
  fill(box,
    t.waiting.length ? [section('Waiting for you'), list(t.waiting.map((c) => row({ ico: 'bell', tone: 'accent', title: c.title, href: c.url })))] : null,
    section('Claude chats'),
    t.chats.length ? list(t.chats.slice(0, 12).map((c) => row({ ico: 'spark', title: c.title, sub: `${LABEL[c.state] || 'Done'} · ${ago(c.at)}`, href: c.url }))) : h('div', { class: 'card small muted', text: 'No Claude chats today.' }),
    section('Changed files'),
    t.projects.length ? list(t.projects.map((p) => row({ ico: 'code', title: p.name, sub: `${n(p.files, 'file')}${p.commits ? `, ${n(p.commits, 'commit')}` : ''} · ${p.some.map((x) => x.split('/').pop()).join(', ')}`, href: `#/p/${p.root}/${enc(p.path)}` }))) : h('div', { class: 'card small muted', text: 'Nothing changed today in your git projects.' }),
    extras.length ? h('div', { class: 'small muted pad', text: `Also: ${extras.join(', ')}.` }) : null,
    t.problems.length ? [section('Routines that did not finish'), list(t.problems.map((p) => row({ ico: 'bolt', tone: 'bad', title: p, href: '#/routines' })))] : null,
    t.alerts.length ? [section('Alerts'), list(t.alerts.map((a) => row({ ico: 'bell', title: a.text, sub: ago(a.at) })))] : null,
    section('Evening summary'),
    h('div', { class: 'card stack' },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: t.settings.on, onchange: (e) => save({ on: e.target.checked }) }), h('span', { text: 'Send me this as a notification every day' })),
      h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Time' }), time)));
}

// ---------- Look ----------
const COLOURS = [['clay', 'Clay'], ['blue', 'Blue'], ['green', 'Green'], ['purple', 'Purple'], ['rose', 'Rose'], ['teal', 'Teal']];
export function viewLook() {
  const box = h('div');
  shell({ title: 'Look', back: '#/laptop', body: box });
  const draw = () => {
    const theme = store('pd-theme') || 'auto';
    const accent = store('pd-accent') || 'clay';
    const set = (k, v) => {
      store(k, v);
      window.pdTheme();
      draw();
    };
    const order = tabOrder();
    const move = (i, to) => {
      [order[i], order[to]] = [order[to], order[i]];
      store('pd-tabs', JSON.stringify(order));
      viewLook();
    };
    fill(box,
      section('Theme'),
      h('div', { class: 'seg in-page' }, [['auto', 'Like the phone'], ['light', 'Light'], ['dark', 'Dark']].map(([v, t]) => h('button', { type: 'button', class: theme === v ? 'on' : '', 'aria-pressed': String(theme === v), text: t, onclick: () => set('pd-theme', v) }))),
      section('Colour'),
      h('div', { class: 'swatches' }, COLOURS.map(([v, t]) => h('button', { type: 'button', class: `swatch${accent === v ? ' on' : ''}`, 'data-accent': v, 'aria-label': t, 'aria-pressed': String(accent === v), onclick: () => set('pd-accent', v) }, accent === v ? icon('check') : null))),
      section('Tabs'),
      list(order.map((id, i) => row({ ico: TABS[id][0], title: TABS[id][1], sub: i === 0 ? 'Opens first' : null, end: h('span', { class: 'row' },
        i ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Move ${TABS[id][1]} up`, onclick: () => move(i, i - 1) }, icon('send')) : null,
        i < order.length - 1 ? h('button', { class: 'icon-btn flip', type: 'button', 'aria-label': `Move ${TABS[id][1]} down`, onclick: () => move(i, i + 1) }, icon('send')) : null) }))),
      h('p', { class: 'small muted foot', text: 'Kept on this phone only.' }));
  };
  draw();
}
