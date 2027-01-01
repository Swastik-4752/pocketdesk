// Photo backup. A web page cannot look into the gallery by itself: the camera folder is picked once, and the phone's
// browser then lets PocketDesk read it while the app is open. Where that is missing, photos are picked by hand.
import { h, fill, api, qs, toast, fail, app, shell, row, list, section, enc } from './app.js';

const MEDIA = /\.(jpe?g|png|gif|webp|hei[cf]|avif|dng|mp4|mov|m4v|3gp|webm|mkv)$/i;
const VIDEO = /\.(mp4|mov|m4v|3gp|webm|mkv)$/i;
const canPick = () => 'showDirectoryPicker' in window;
const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };
const prefs = () => ({ videos: true, wifi: true, since: 0, ...JSON.parse(store('pd-backup') || '{}') });
const setPrefs = (p) => store('pd-backup', JSON.stringify({ ...prefs(), ...p }));

/** A tiny store for the picked folder and the names already sent (folder handles do not fit in localStorage). */
function db(mode, work) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('pd-backup', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', mode);
      const ask = work(tx.objectStore('kv'));
      tx.oncomplete = () => { open.result.close(); resolve(ask?.result); };
      tx.onabort = tx.onerror = () => { open.result.close(); reject(tx.error); };
    };
  });
}
const get = (k) => db('readonly', (s) => s.get(k)).catch(() => undefined);
const put = (k, v) => db('readwrite', (s) => s.put(v, k));

const job = { on: false, text: '', stop: false, ask: false, listeners: new Set() };
const tell = (patch) => {
  Object.assign(job, patch);
  for (const fn of [...job.listeners]) if (fn() === false) job.listeners.delete(fn);
};
const mobileData = () => prefs().wifi && navigator.connection?.type === 'cellular';

/** Sends what the laptop does not have yet. Returns { sent, skipped }. */
async function send(files) {
  let sent = 0;
  let skipped = 0;
  const ok = [];
  for (let i = 0; i < files.length && !job.stop; i += 100) {
    const part = files.slice(i, i + 100);
    const { missing, max } = await api('POST', '/api/photos/check', { files: part.map((f) => ({ name: f.name, size: f.size, at: f.lastModified })) }, { auto: true });
    const need = new Set(missing);
    for (let j = 0; j < part.length; j++) {
      const f = part[j];
      if (job.stop) break;
      if (need.has(j)) {
        if (mobileData()) throw new Error('Paused: the phone is on mobile data.');
        if (f.size > max) {
          skipped++;
          continue;
        }
        tell({ text: `Copying ${i + j + 1} of ${files.length}…` });
        await api('POST', `/api/photos/upload?${qs({ name: f.name, size: f.size, at: f.lastModified })}`, undefined, { raw: f, auto: true });
        sent++;
      }
      ok.push(f.name);
    }
  }
  return { sent, skipped, ok };
}
async function work(run) {
  if (job.on) return;
  tell({ on: true, stop: false, text: 'Looking for new photos…' });
  let text;
  try {
    const { sent, skipped } = await run();
    text = `${sent ? `${sent} new photo${sent === 1 ? '' : 's'} copied` : 'Everything is on the laptop'}${skipped ? `. ${skipped} too large, use Send for those` : ''}`;
    store('pd-backup-last', JSON.stringify({ at: Date.now(), text }));
    if (sent) toast(`Photo backup: ${text}`);
  } catch (e) {
    text = e.message;
  }
  tell({ on: false, text });
}

const fromFolder = (dir) => work(async () => {
  const p = prefs();
  const seen = new Set(await get('sent'));
  const files = [];
  for await (const it of dir.values()) {
    if (it.kind !== 'file' || !MEDIA.test(it.name) || seen.has(it.name) || it.name.startsWith('.')) continue;
    if (!p.videos && VIDEO.test(it.name)) continue;
    const f = await it.getFile().catch(() => null);
    if (f?.size && f.lastModified >= p.since) files.push(f);
  }
  files.sort((a, b) => a.lastModified - b.lastModified);
  let done = { sent: 0, skipped: 0 };
  // in portions, so a break in the middle does not lose track of what was already copied
  for (let i = 0; i < files.length && !job.stop; i += 100) {
    const r = await send(files.slice(i, i + 100));
    r.ok.forEach((n) => seen.add(n));
    await put('sent', [...seen]);
    done = { sent: done.sent + r.sent, skipped: done.skipped + r.skipped };
  }
  return done;
});

/** When the app opens: copies new photos if the phone still allows it, else Home offers a button. */
export async function autoBackup() {
  if (!canPick() || app.locked) return;
  const dir = await get('folder');
  if (!dir || mobileData()) return;
  const may = await dir.queryPermission({ mode: 'read' }).catch(() => 'denied');
  if (may === 'granted') return fromFolder(dir);
  tell({ ask: true });
}
async function resume() {
  const dir = await get('folder');
  if (!dir) return void (location.hash = '#/backup');
  if ((await dir.requestPermission({ mode: 'read' }).catch(() => 'denied')) !== 'granted') return toast('The phone did not allow reading the folder', true);
  tell({ ask: false });
  return fromFolder(dir);
}

/** The line on Home: only there when a backup runs or needs a tap. */
export function backupCard() {
  const box = h('div');
  const draw = () => fill(box, job.on ? h('div', { class: 'card row' }, h('span', { class: 'spinner' }), h('span', { class: 'grow', text: `Photo backup: ${job.text}` }))
    : job.ask ? h('div', { class: 'card row' }, h('span', { class: 'grow', text: 'Copy new photos to the laptop?' }), h('button', { class: 'btn small primary', type: 'button', text: 'Copy', onclick: resume })) : null);
  let shown = false;
  job.listeners.add(() => {
    shown ||= box.isConnected;
    if (shown && !box.isConnected) return false;
    draw();
  });
  draw();
  return box;
}

export async function viewBackup() {
  const box = h('div');
  shell({ title: 'Photo backup', back: '#/home', body: box });
  const pick = h('input', { type: 'file', multiple: true, accept: 'image/*,video/*', hidden: true });
  pick.onchange = () => pick.files.length && work(() => send([...pick.files]));
  const [folder, place] = await Promise.all([canPick() ? get('folder') : null, api('GET', '/api/photos').catch((e) => (fail(e), null))]);
  let dir = folder;
  const choose = async () => {
    let next;
    try {
      next = await window.showDirectoryPicker({ id: 'pd-camera', mode: 'read', startIn: 'pictures' });
    } catch (e) {
      if (e.name !== 'AbortError') toast(e.message, true);
      return;
    }
    const all = confirm('Copy the photos that are already there too?\n\nOK = all of them, Cancel = only new ones from now on');
    setPrefs({ since: all ? 0 : Date.now() });
    await put('sent', []);
    await put('folder', next);
    dir = next;
    tell({ ask: false });
    fromFolder(dir);
  };
  const tick = (key, text) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: prefs()[key], onchange: (e) => setPrefs({ [key]: e.target.checked }) }), h('span', { text }));
  const draw = () => {
    let last = null;
    try { last = JSON.parse(store('pd-backup-last')); } catch { /* none yet */ }
    fill(box,
      h('p', { class: 'lede', text: 'Copies this phone’s photos to the laptop. Nothing is deleted on either side.' }),
      job.on ? h('div', { class: 'card row' }, h('span', { class: 'spinner' }), h('span', { class: 'grow', text: job.text }), h('button', { class: 'btn small danger', type: 'button', text: 'Stop', onclick: () => tell({ stop: true }) }))
        : job.text || last ? h('div', { class: 'card small', text: job.text || `${last.text} (${new Date(last.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })})` }) : null,
      canPick() ? h('div', { class: 'card stack' },
        h('h3', { text: dir ? `Folder: ${dir.name}` : 'New photos by themselves' }),
        h('div', { class: 'small muted', text: dir ? 'New photos are copied each time you open PocketDesk. The phone may ask you to allow it again; Home then shows a Copy button.' : 'Pick the folder of your camera once, usually DCIM, then Camera. After that, new photos are copied each time you open PocketDesk.' }),
        h('div', { class: 'row wrap' },
          dir ? h('button', { class: 'btn primary', type: 'button', disabled: job.on, text: 'Copy now', onclick: resume }) : null,
          h('button', { class: `btn${dir ? '' : ' primary'}`, type: 'button', disabled: job.on, text: dir ? 'Other folder' : 'Pick the camera folder', onclick: choose }),
          dir ? h('button', { class: 'btn', type: 'button', disabled: job.on, text: 'Turn off', onclick: async () => { await put('folder', undefined); dir = null; tell({ ask: false, text: '' }); } }) : null),
        tick('videos', 'Videos too'), tick('wifi', 'Not on mobile data, when the phone tells which one it uses'))
        : h('div', { class: 'card small', text: 'This browser cannot read the camera folder, so new photos cannot be copied by themselves. Pick them below. Photos already on the laptop are skipped.' }),
      section('By hand'),
      list(row({ ico: 'image', title: 'Pick photos and videos', sub: 'Choose many at once', onclick: () => pick.click(), disabled: job.on, end: null }),
        place?.at ? row({ ico: 'folder', title: 'See them on the laptop', sub: place.dir, href: `#/gallery/${place.at.rootId}/${enc(place.at.rel)}` }) : null),
      pick,
      h('p', { class: 'small muted foot', text: 'Works while PocketDesk is open on the screen. If you leave it, it carries on the next time.' }));
  };
  job.listeners.add(() => (box.isConnected ? draw() : false));
  draw();
}
