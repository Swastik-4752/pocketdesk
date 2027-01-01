import path from 'node:path';
import { httpErr, readJson, uuid, writeJsonAtomic } from './util.js';

const TICK_MS = 20_000;
const LATE_MS = 10 * 60_000; // the laptop was busy or just woke up: still run it, but not hours later
const MAX_ROUTINES = 30;
const MAX_STEPS = 12;
const MAX_WAIT_S = 600;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The moment today at which `time` ("HH:MM", laptop clock) was due, or null when it is not a chosen day or still to come. */
export function dueAt(time, days, now) {
  if (!TIME_RE.test(String(time))) return null;
  const d = new Date(now);
  if (days?.length && !days.includes(d.getDay())) return null;
  const [h, m] = time.split(':').map(Number);
  d.setHours(h, m, 0, 0);
  return d.getTime() <= now ? d.getTime() : null;
}

/**
 * Routines: a short list of steps that runs with one tap or at a set time. Each step is something the phone could
 * already do by itself (ask Jarvis, open a link, run a command, start Claude, lock...), so the same limits apply.
 * Kept in data/routines.json. A routine stops at the first step that fails.
 */
export class Routines {
  /** steps: { type: async (step, by) => note } does the work; the server passes these in. */
  constructor(cfg, { steps, push, activity, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref?.()) }) {
    Object.assign(this, { cfg, steps, push, activity, now, sleep });
    this.file = path.join(cfg.dataDir, 'routines.json');
    this.items = readJson(this.file, []);
    this.runs = new Map(); // id -> { state, step, total, error, startedAt, endedAt, stop }
    this.timer = null;
  }

  list() {
    return this.items.map((r) => {
      const run = this.runs.get(r.id);
      return { ...r, run: run ? { state: run.state, step: run.step, total: run.total, error: run.error, endedAt: run.endedAt } : null };
    });
  }

  get(id) {
    const r = this.items.find((x) => x.id === id);
    if (!r) throw httpErr(404, 'No such routine');
    return r;
  }

  async write() {
    await writeJsonAtomic(this.file, this.items);
  }

  /** Adds a routine, or replaces the one with the same id. */
  async save(input) {
    const old = input.id ? this.get(input.id) : null;
    if (!old && this.items.length >= MAX_ROUTINES) throw httpErr(400, `At most ${MAX_ROUTINES} routines`);
    const clean = { id: old?.id || uuid(), ...this.check(input) };
    // a time that has already passed today starts tomorrow, not the moment it is saved
    if (clean.at) clean.lastDue = dueAt(clean.at.time, clean.at.days, this.now());
    if (old) this.items[this.items.indexOf(old)] = clean;
    else this.items.push(clean);
    await this.write();
    return clean;
  }

  async remove(id) {
    const r = this.get(id);
    this.stop(id);
    this.items = this.items.filter((x) => x !== r);
    this.runs.delete(id);
    await this.write();
    return { ok: true, name: r.name };
  }

  check({ name, steps, at }) {
    name = String(name || '').trim().slice(0, 40);
    if (!name) throw httpErr(400, 'Give the routine a name');
    if (!Array.isArray(steps) || !steps.length) throw httpErr(400, 'Add at least one step');
    if (steps.length > MAX_STEPS) throw httpErr(400, `At most ${MAX_STEPS} steps`);
    const text = (v, max, what) => {
      const s = String(v ?? '').trim();
      if (!s) throw httpErr(400, `${what} is empty`);
      if (s.length > max) throw httpErr(400, `${what} is longer than ${max} characters`);
      return s;
    };
    const folder = (s) => {
      const rootId = Number(s.rootId ?? 0);
      const rel = String(s.rel || '').replace(/\\/g, '/');
      if (!this.cfg.roots[rootId]) throw httpErr(400, 'Unknown folder');
      if (rel.split('/').some((x) => x === '..' || x.includes(':'))) throw httpErr(400, 'Bad folder');
      return { rootId, rel };
    };
    const clean = steps.map((s) => {
      switch (s?.type) {
        case 'jarvis': return { type: 'jarvis', text: text(s.text, 1500, 'What to ask Jarvis') };
        case 'notify': return { type: 'notify', text: text(s.text, 180, 'The notification') };
        case 'claude': return { type: 'claude', text: text(s.text, 4000, 'What Claude should do'), ...folder(s) };
        case 'command': {
          const cmd = text(s.text, 2000, 'The command');
          if (/[\0\r\n]/.test(cmd)) throw httpErr(400, 'A command is one line');
          return { type: 'command', text: cmd, shell: s.shell === 'powershell' ? 'powershell' : 'cmd', ...folder(s) };
        }
        case 'url': {
          const url = text(s.text, 2000, 'The link');
          if (!/^https?:\/\/\S+$/i.test(url)) throw httpErr(400, 'A link starts with http:// or https://');
          return { type: 'url', text: url };
        }
        case 'wait': {
          const seconds = Number(s.seconds);
          if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_WAIT_S) throw httpErr(400, `Waiting is 1 to ${MAX_WAIT_S} seconds`);
          return { type: 'wait', seconds };
        }
        case 'power':
          if (s.action !== 'lock' && s.action !== 'sleep') throw httpErr(400, 'Pick lock or sleep');
          return { type: 'power', action: s.action };
        default: throw httpErr(400, 'Unknown step');
      }
    });
    if (!at) return { name, steps: clean, at: null };
    if (!TIME_RE.test(String(at.time))) throw httpErr(400, 'Pick a time');
    const days = [...new Set((Array.isArray(at.days) ? at.days : []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
    return { name, steps: clean, at: { time: at.time, days, on: at.on !== false } };
  }

  /** Starts a routine and returns at once; the phone follows it through list(). */
  start(id, by = 'Routine', { timed = false } = {}) {
    const r = this.get(id);
    if (this.runs.get(id)?.state === 'running') throw httpErr(409, `"${r.name}" is already running`);
    const run = { state: 'running', step: 0, total: r.steps.length, error: null, startedAt: this.now(), endedAt: null, stop: false };
    this.runs.set(id, run);
    this.activity?.log(by, 'Routine started', r.name);
    run.done = this.go(r, run, by, timed);
    return { ok: true };
  }

  async go(r, run, by, timed) {
    try {
      for (const step of r.steps) {
        if (run.stop) break;
        run.step++;
        if (step.type === 'wait') {
          for (let left = step.seconds; left > 0 && !run.stop; left--) await this.sleep(1000);
        } else await this.steps[step.type](step, by);
      }
      run.state = run.stop ? 'stopped' : 'done';
    } catch (e) {
      run.state = 'failed';
      run.error = `Step ${run.step}: ${e.message}`;
    }
    run.endedAt = this.now();
    this.activity?.log(by, `Routine ${run.state === 'done' ? 'finished' : run.state}`, `${r.name}${run.error ? ` - ${run.error}` : ''}`);
    if (run.state === 'failed' || (timed && run.state === 'done')) {
      await this.push?.notify({ title: run.error ? `${r.name} stopped` : `${r.name} finished`, body: run.error || `${run.total} step${run.total === 1 ? '' : 's'} done.`, url: '/#/routines', tag: `routine-${r.id}` })?.catch(() => {});
    }
  }

  stop(id) {
    const run = this.runs.get(id);
    if (run?.state === 'running') run.stop = true;
    return { ok: true };
  }

  /** Panic button: stop what runs and switch every set time off, so nothing starts later by itself. */
  async halt() {
    for (const id of this.runs.keys()) this.stop(id);
    for (const r of this.items) if (r.at) r.at.on = false;
    await this.write();
  }

  startClock() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick().catch((e) => console.error('[routines]', e.message)), TICK_MS);
    this.timer.unref();
  }

  stopClock() {
    clearInterval(this.timer);
    this.timer = null;
  }

  /** One look at the clock. Exposed for tests. */
  async tick() {
    const now = this.now();
    const ready = this.items.filter((r) => {
      if (!r.at?.on) return false;
      const due = dueAt(r.at.time, r.at.days, now);
      if (due == null || due <= (r.lastDue || 0)) return false;
      r.lastDue = due;
      return true;
    });
    if (!ready.length) return;
    await this.write(); // remembered first: a restart must not run it a second time
    for (const r of ready) {
      if (now - r.lastDue > LATE_MS) {
        this.activity?.log('Routine', 'Routine skipped', `${r.name} - the laptop was off or asleep at ${r.at.time}`);
        continue;
      }
      if (this.runs.get(r.id)?.state !== 'running') this.start(r.id, 'Routine', { timed: true });
    }
  }
}
