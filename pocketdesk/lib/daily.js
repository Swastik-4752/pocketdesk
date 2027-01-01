import fsp from 'node:fs/promises';
import path from 'node:path';
import { dueAt } from './routines.js';
import { httpErr, readJson, writeJsonAtomic } from './util.js';

const TICK_MS = 60_000;
const MAX_PROJECTS = 15;
const CACHE_MS = 30_000;

/**
 * What happened today: chats Claude worked on, what waits for an answer, files changed in git projects, commands and
 * routines. Shown on the phone's Today page, and sent once a day as a notification.
 */
export class Daily {
  constructor(cfg, { sessions, laptopChats, files, git, activity, push, now = Date.now }) {
    Object.assign(this, { cfg, sessions, laptopChats, files, git, activity, push, now });
    this.file = path.join(cfg.dataDir, 'daily.json');
    this.st = { on: true, time: '21:00', lastSent: 0, ...readJson(this.file, {}) };
    // a fresh install, or the first start after this was added, begins with the next evening
    if (!this.st.lastSent) this.st.lastSent = now();
    this.cache = null;
    this.timer = null;
  }

  settings() {
    return { on: this.st.on, time: this.st.time };
  }

  async set({ on, time }) {
    if (time !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(time))) throw httpErr(400, 'Pick a time');
    if (on !== undefined) this.st.on = !!on;
    if (time !== undefined) this.st.time = time;
    this.st.lastSent = this.now(); // a time already past today starts tomorrow
    await writeJsonAtomic(this.file, this.st);
    return this.settings();
  }

  midnight() {
    return new Date(this.now()).setHours(0, 0, 0, 0);
  }

  async today() {
    if (this.cache && this.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const since = this.midnight();
    const phone = this.sessions.list();
    const own = new Set(phone.map((s) => s.sdkSessionId).filter(Boolean));
    const laptop = (await this.laptopChats.list({ limit: 60 }).catch(() => ({ sessions: [] }))).sessions || [];
    const chats = [
      ...phone.filter((s) => s.updatedAt >= since).map((s) => ({ title: s.title, state: s.state, at: s.updatedAt, url: `#/s/${s.id}` })),
      ...laptop.filter((c) => c.updatedAt >= since && !own.has(c.id)).map((c) => ({ title: c.title, state: 'laptop', at: c.updatedAt, url: `#/pc/${c.id}` })),
    ].sort((a, b) => b.at - a.at);
    const log = this.activity.list(1000).filter((i) => i.at >= since);
    const count = (re) => log.filter((i) => re.test(i.action)).length;
    const value = {
      since,
      chats,
      waiting: phone.filter((s) => s.pendingCount).map((s) => ({ title: s.title, url: `#/s/${s.id}` })),
      projects: await this.changes(since),
      commands: count(/^Ran command$/),
      routines: count(/^Routine finished$/),
      problems: log.filter((i) => i.action === 'Routine failed' || i.action === 'Routine skipped').map((i) => i.detail).slice(0, 5),
      alerts: log.filter((i) => i.action === 'Alert').map((i) => ({ at: i.at, text: i.detail })).slice(0, 8),
    };
    this.cache = { at: this.now(), value };
    return value;
  }

  /** Git projects with files or commits from today. Only reads. */
  async changes(since) {
    const projects = (await this.files.projects().catch(() => [])).filter((p) => p.git).slice(0, MAX_PROJECTS);
    const out = [];
    const todo = [...projects];
    const work = async () => {
      for (let p; (p = todo.shift());) {
        const dir = path.join(this.cfg.roots[p.root].real, p.path);
        const names = new Set();
        let commits = 0;
        const env = { GIT_OPTIONAL_LOCKS: '0' };
        const log = await this.git.runFn(dir, ['log', `--since=${new Date(since).toISOString()}`, '--name-only', '--pretty=format:%x00'], { env }).catch(() => '');
        for (const line of log.split(/\r?\n/)) {
          if (line === '\0') commits++;
          else if (line) names.add(line);
        }
        const status = await this.git.runFn(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all'], { env }).catch(() => '');
        const open = status.split('\0').filter((x) => x[2] === ' ').map((x) => x.slice(3)).slice(0, 500);
        await Promise.all(open.map(async (n) => {
          const st = await fsp.stat(path.join(dir, n)).catch(() => null);
          if (st && st.mtimeMs >= since) names.add(n);
        }));
        if (names.size || commits) out.push({ name: p.name, root: p.root, path: p.path, files: names.size, commits, some: [...names].slice(0, 3) });
      }
    };
    await Promise.all([work(), work(), work()]);
    return out.sort((a, b) => b.files - a.files);
  }

  /** The day in one or two short lines, for the notification. */
  static words(t) {
    const n = (c, one, many = `${one}s`) => `${c} ${c === 1 ? one : many}`;
    const files = t.projects.reduce((a, p) => a + p.files, 0);
    const parts = [];
    if (t.chats.length) parts.push(`${n(t.chats.length, 'Claude chat')}`);
    if (files) parts.push(`${n(files, 'file')} changed in ${n(t.projects.length, 'project')}`);
    if (t.commands) parts.push(n(t.commands, 'command'));
    if (t.routines) parts.push(n(t.routines, 'routine'));
    return {
      title: t.waiting.length ? `Today: ${n(t.waiting.length, 'chat')} waiting for you` : 'Your day on the laptop',
      body: parts.length ? `${parts.join(', ')}.` : 'A quiet day: nothing changed.',
    };
  }

  startClock() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick().catch((e) => console.error('[daily]', e.message)), TICK_MS);
    this.timer.unref();
  }

  /** One look at the clock. Exposed for tests. */
  async tick() {
    if (!this.st.on) return;
    const due = dueAt(this.st.time, [], this.now());
    if (due == null || due <= this.st.lastSent) return;
    this.st.lastSent = this.now();
    await writeJsonAtomic(this.file, this.st);
    await this.push?.notify({ ...Daily.words(await this.today()), url: '/#/today', tag: 'today' });
  }
}
