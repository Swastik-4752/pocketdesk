import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const MAX_NAMES = 150_000;
const KEEP_MS = 3 * 60_000; // the list of names is dropped again when nobody searches
const FRESH_MS = 2 * 60_000;
const FIRST_WAIT_MS = 1500;
const READERS = 12;
// Windows' own folders: huge, and nothing in them is worth finding from a phone
const SKIP = new Set(['windows', 'program files', 'program files (x86)', 'programdata', 'appdata', 'system volume information', 'recovery', 'perflogs', 'msocache', 'windows.old']);

/** One search over file names, projects and chats. File names are read into memory when a search starts, never stored. */
export class Search {
  constructor(cfg, { files, sessions, laptopChats, home = process.env.POCKETDESK_HOME || os.homedir(), now = Date.now }) {
    Object.assign(this, { cfg, files, sessions, laptopChats, home, now });
    this.index = null;
    this.dropTimer = null;
  }

  /** Where to look, best first: the shared folders, then your own folder, then whole drives. */
  seeds() {
    const isDrive = (r) => path.parse(r.real).root === r.real;
    const roots = this.cfg.roots.map((r, id) => ({ abs: r.real, root: id, rel: '', drive: isDrive(r) }));
    const seeds = roots.filter((r) => !r.drive);
    try {
      const at = this.files.locate(this.home);
      if (at.rel) seeds.push({ abs: this.home, root: at.rootId, rel: at.rel });
    } catch {
      /* your own folder is not shared */
    }
    seeds.push(...roots.filter((r) => r.drive));
    const seen = new Set();
    return seeds.filter((s) => !seen.has(s.abs.toLowerCase()) && seen.add(s.abs.toLowerCase()));
  }

  names() {
    clearTimeout(this.dropTimer);
    this.dropTimer = setTimeout(() => (this.index = null), KEEP_MS);
    this.dropTimer.unref?.();
    if (this.index && (!this.index.done || this.now() - this.index.at < FRESH_MS)) return this.index;
    const ix = { at: this.now(), done: false, full: false, dirs: [], name: [], dir: [], folder: [] };
    ix.ready = this.build(ix).catch((e) => console.error('[search]', e.message)).finally(() => (ix.done = true));
    this.index = ix;
    return ix;
  }

  async build(ix) {
    const seeds = this.seeds();
    const starts = new Set(seeds.map((s) => s.abs.toLowerCase()));
    for (const seed of seeds) {
      let level = [seed];
      while (level.length && !ix.full) {
        const next = [];
        const todo = level.values();
        const read = async () => {
          for (const d of todo) {
            if (ix.full) return;
            const items = await fsp.readdir(d.abs, { withFileTypes: true }).catch(() => []);
            const at = ix.dirs.push({ root: d.root, rel: d.rel }) - 1;
            for (const it of items) {
              // links and junctions are neither, so a walk can never leave the shared folders or go in circles
              const folder = it.isDirectory();
              if (!folder && !it.isFile()) continue;
              if (it.name[0] === '$' || this.files.isDenied(it.name) || this.files.isHidden(it.name)) continue;
              if (folder && (it.name[0] === '.' || SKIP.has(it.name.toLowerCase()))) continue;
              if (ix.name.length >= MAX_NAMES) return void (ix.full = true);
              ix.name.push(it.name);
              ix.dir.push(at);
              ix.folder.push(folder);
              const abs = path.join(d.abs, it.name);
              if (folder && !starts.has(abs.toLowerCase())) next.push({ abs, root: d.root, rel: d.rel ? `${d.rel}/${it.name}` : it.name });
            }
          }
        };
        await Promise.all(Array.from({ length: READERS }, read));
        level = next;
      }
    }
  }

  async find(q) {
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    const ix = this.names(); // also warms up when the search page opens with an empty box
    if (!words.length) return { files: [], projects: [], chats: [], more: false };
    if (!ix.done) await Promise.race([ix.ready, new Promise((r) => setTimeout(r, FIRST_WAIT_MS))]);
    const has = (text) => {
      const t = String(text || '').toLowerCase();
      return words.every((w) => t.includes(w));
    };
    const [projects, laptop] = await Promise.all([
      this.files.projects().catch(() => []),
      this.laptopChats.list({ limit: 200 }).then((r) => r.sessions || []).catch(() => []),
    ]);
    const phone = this.sessions.list();
    const own = new Set(phone.map((s) => s.sdkSessionId).filter(Boolean));
    const hits = projects.filter((p) => has(p.name)).slice(0, 6).map((p) => ({ name: p.name, root: p.root, path: p.path }));
    return {
      files: this.match(ix, words).filter((f) => !hits.some((p) => p.root === f.root && p.path === f.path)),
      projects: hits,
      chats: [
        ...phone.filter((s) => has(`${s.title} ${s.preview} ${s.rel}`)).map((s) => ({ title: s.title, sub: s.rel || s.rootName, at: s.updatedAt, url: `#/s/${s.id}` })),
        ...laptop.filter((c) => !own.has(c.id) && has(`${c.title} ${c.firstPrompt || ''} ${c.lastPrompt || ''} ${c.cwd || ''}`)).map((c) => ({ title: c.title, sub: 'From PC', at: c.updatedAt, url: `#/pc/${c.id}` })),
      ].sort((a, b) => b.at - a.at).slice(0, 8),
      more: !ix.done,
    };
  }

  /** Every word must be in the path and at least one in the name itself. Exact and early matches come first. */
  match(ix, words) {
    const best = [];
    for (let i = 0; i < ix.name.length; i++) {
      const name = ix.name[i].toLowerCase();
      if (!words.some((w) => name.includes(w))) continue;
      const d = ix.dirs[ix.dir[i]];
      let score = 0;
      let rel = null;
      let ok = true;
      for (const w of words) {
        const at = name.indexOf(w);
        if (at >= 0) score += at === 0 ? 5 : /[^a-z0-9]/.test(name[at - 1]) ? 4 : 2;
        else {
          rel ??= d.rel.toLowerCase();
          if (!rel.includes(w)) {
            ok = false;
            break;
          }
          score += 1;
        }
      }
      if (!ok) continue;
      if (name === words[0] || name.replace(/\.[^.]+$/, '') === words.join(' ')) score += 6;
      score -= Math.min(3, d.rel.split('/').length * 0.4) + name.length * 0.01;
      best.push({ score, i });
    }
    return best.sort((a, b) => b.score - a.score).slice(0, 30).map(({ i }) => {
      const d = ix.dirs[ix.dir[i]];
      return { name: ix.name[i], root: d.root, path: d.rel ? `${d.rel}/${ix.name[i]}` : ix.name[i], dir: ix.folder[i] };
    });
  }
}
