import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { APP_DIR } from './config.js';
import { httpErr, uuid } from './util.js';
import { lockScreen } from './guard.js';

const START_MS = 20_000;
const CALL_MS = 10_000;
const BEAT_MS = 30_000; // no sign of life from the phone for this long ends the live screen
const CONTROL_IDLE_MS = 10 * 60_000; // control switches off after this long without a touch or key
const LINGER_MS = 30_000; // the helper stays ready this long after the screen is closed
const MAX_EVENTS = 200;

const who2id = (who) => (who?.kind === 'device' ? who.device.id : 'laptop');

/** Tailscale's own address ranges. */
export function isTailnet(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 100 && b >= 64 && b <= 127;
  }
  return net.isIPv6(ip) && ip.toLowerCase().startsWith('fd7a:115c:a1e0:');
}

/** Phones hide their address in the video request. PocketDesk knows it from Tailscale, so it is filled in here. */
export function fillAddress(sdp, ip) {
  if (!isTailnet(ip)) return sdp;
  return sdp.replace(/^(a=candidate:\S+ \d+ \S+ \d+ )\S+\.local( \d+ typ host)/gm, `$1${ip}$2`);
}

/** Leaves only the laptop's Tailscale addresses in the answer, so video never uses another network path. */
export function onlyTailnet(sdp) {
  return sdp.split(/\r?\n/).filter((l) => {
    const m = /^a=candidate:\S+ \d+ \S+ \d+ (\S+) /.exec(l);
    return !m || isTailnet(m[1]);
  }).join('\r\n');
}

/**
 * The live laptop screen: starts the video helper (live/main.cjs, run by the Electron that comes with Jarvis),
 * lets ONE device watch at a time, and switches mouse and keyboard control on only after the PIN.
 */
export class Live {
  constructor(cfg, { lock, auth, desk, activity, checkPin, spawnFn = spawn, lockFn = lockScreen, now = Date.now }) {
    Object.assign(this, { cfg, lock, auth, desk, activity, checkPin, spawnFn, lockFn, now });
    this.private = false; // the laptop's own screen is black; stays so when the phone leaves
    this.child = null;
    this.ready = null;
    this.waiting = new Map();
    this.seq = 0;
    this.session = null; // { id, who, key, beatAt, control, inputAt }
    this.grants = new Map(); // device -> until: PIN typed for control not long ago
    this.linger = null;
    this.watch = null;
    this.marked = false; // a red outline is on the laptop's screen
    this.markMs = 8000;
  }

  // ---------- helper process ----------
  paths() {
    if (process.platform !== 'win32' || !this.cfg.jarvisDir) return null;
    const mods = path.join(path.resolve(this.cfg.jarvisDir), 'node_modules');
    const exe = path.join(mods, 'electron', 'dist', 'electron.exe');
    const koffi = path.join(mods, 'koffi');
    return fs.existsSync(exe) && fs.existsSync(koffi) ? { exe, koffi } : null;
  }

  helper() {
    if (this.ready) return this.ready;
    const p = this.paths();
    if (!p) throw httpErr(409, 'The live screen needs Jarvis installed: run "npm ci" and "npx install-electron" once in the jarvis folder on the laptop', { noLive: true });
    const env = { ...process.env, PD_LIVE_DATA: path.join(this.cfg.dataDir, 'live'), PD_LIVE_KOFFI: p.koffi };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = this.spawnFn(p.exe, [path.join(APP_DIR, 'live', 'main.cjs')], { env, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    this.child = child;
    this.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill();
        reject(httpErr(504, 'The live screen did not start in time'));
      }, START_MS);
      const gone = () => {
        clearTimeout(timer);
        reject(httpErr(502, 'The live screen stopped on the laptop'));
        if (this.child !== child) return;
        this.child = null;
        this.ready = null;
        for (const w of this.waiting.values()) w.reject(httpErr(502, 'The live screen stopped on the laptop'));
        this.waiting.clear();
        const wasPrivate = this.private;
        this.lockIfPrivate();
        this.drop();
        if (wasPrivate) this.helper().then(() => this.rest(), () => {}); // starting it again brings brightness and pointer back
      };
      child.on('error', gone);
      child.on('exit', gone);
      child.on('message', (m) => {
        if (m.ready) {
          clearTimeout(timer);
          return resolve();
        }
        if (m.private === false) {
          if (this.child !== child || !this.private) return;
          this.private = false;
          this.activity.log(this.session?.who || null, 'Private screen off');
          if (!this.session) this.rest();
          return;
        }
        const w = this.waiting.get(m.id);
        if (!w) return;
        this.waiting.delete(m.id);
        if (m.ok) w.resolve(m.result);
        else w.reject(httpErr(409, `The laptop could not show its screen: ${m.error}`));
      });
    });
    this.ready.catch(() => {});
    return this.ready;
  }

  async call(op, data = {}) {
    await this.helper();
    const child = this.child;
    if (!child) throw httpErr(502, 'The live screen stopped on the laptop');
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(httpErr(504, 'The live screen did not answer in time'));
      }, CALL_MS);
      const end = (fn) => (v) => (clearTimeout(timer), fn(v));
      this.waiting.set(id, { resolve: end(resolve), reject: end(reject) });
      child.send({ ...data, id, op }, (e) => e && this.waiting.get(id)?.reject(httpErr(502, 'The live screen stopped on the laptop')));
    });
  }

  // ---------- who is watching ----------
  allowed(who) {
    return who.kind === 'laptop' || (this.auth.devices.some((d) => d.id === who.device.id) && !this.lock.isLocked(who.device.id));
  }

  /** The caller's own session, or an error the phone understands. */
  mine(id, who) {
    const s = this.session;
    if (!s || s.id !== id || s.key !== who2id(who)) throw httpErr(410, 'The live screen was closed', { liveOver: true });
    return s;
  }

  async start(who, { quality } = {}) {
    if (this.desk.peekState(who).pinNeeded) throw httpErr(401, 'Type your PIN to see the screen', { needPin: true });
    if (this.session?.control) this.activity.log(this.session.who, 'Laptop control off');
    clearTimeout(this.linger);
    const s = { id: uuid(), who, key: who2id(who), beatAt: this.now(), control: false, inputAt: 0 };
    this.session = s; // the newest viewer wins
    try {
      await this.call('control', { on: false });
      const r = await this.call('start', { quality: String(quality || 'smooth') });
      this.mine(s.id, who);
      this.watch ||= setInterval(() => this.check(), 2000);
      this.watch.unref?.();
      this.activity.log(who, 'Live screen opened');
      return { id: s.id, locked: !!r?.locked, private: this.private, ...this.controlInfo(who) };
    } catch (e) {
      if (this.session === s) await this.stop();
      throw e;
    }
  }

  async offer(id, who, sdp, ip) {
    this.mine(id, who);
    if (typeof sdp !== 'string' || sdp.length > 100_000) throw httpErr(400, 'Bad video request');
    const answer = await this.call('offer', { sdp: fillAddress(sdp, ip) });
    this.mine(id, who);
    return { sdp: who.kind === 'device' ? onlyTailnet(answer) : answer };
  }

  async frame(id, who, after, width) {
    this.mine(id, who);
    const r = await this.call('frame', { after: Number(after) || 0, width: Number(width) || 1280 });
    this.mine(id, who);
    return r;
  }

  beat(id, who, active) {
    const s = this.mine(id, who);
    s.beatAt = this.now();
    if (active && s.control) this.used(s);
    return { control: s.control, private: this.private };
  }

  // ---------- control ----------
  controlInfo(who) {
    const device = who.kind === 'device';
    return { pinSet: !device || this.lock.enabled(), pinNeeded: device && !((this.grants.get(who.device.id) || 0) > this.now()) };
  }

  used(s) {
    s.inputAt = this.now();
    if (s.who.kind === 'device') this.grants.set(s.key, s.inputAt + CONTROL_IDLE_MS);
  }

  async control(id, who, on, pin) {
    const s = this.mine(id, who);
    if (!on) {
      this.grants.delete(s.key);
      await this.controlOff(s);
      return { control: false };
    }
    if (who.kind === 'device') {
      if (!this.lock.enabled()) throw httpErr(403, 'Set a PIN first (Laptop → Security)', { pinMissing: true });
      if (this.controlInfo(who).pinNeeded) {
        if (pin == null || pin === '') throw httpErr(401, 'Type your PIN', { needPin: true });
        await this.checkPin(who, pin);
      }
    }
    await this.call('control', { on: true });
    if (this.session !== s) {
      await this.call('control', { on: false });
      this.mine(id, who);
    }
    s.control = true;
    this.used(s);
    this.activity.log(who, 'Laptop control on');
    return { control: true };
  }

  async controlOff(s) {
    if (!s.control) return;
    s.control = false;
    this.activity.log(s.who, 'Laptop control off');
    await this.call('control', { on: false });
  }

  async input(id, who, events) {
    const s = this.mine(id, who);
    if (!s.control) throw httpErr(403, 'Control is off', { controlOff: true });
    if (!Array.isArray(events) || events.length > MAX_EVENTS) throw httpErr(400, 'Bad input');
    this.used(s);
    await this.call('input', { events });
    return { ok: true };
  }

  /** Makes the laptop's own screen black, or shows it again (lock: locks Windows first). Needs control, so the PIN. */
  async setPrivate(id, who, on, lock) {
    const s = this.mine(id, who);
    if (!s.control) throw httpErr(403, 'Switch control on first', { controlOff: true });
    this.used(s);
    const was = this.private;
    if (on) this.private = true; // from here on a crash locks Windows
    try {
      await this.call('private', { on, lock });
    } catch (e) {
      if (on) this.private = was;
      throw e;
    }
    if (on && !was) this.activity.log(who, 'Private screen on');
    return { private: this.private };
  }

  /** The open windows, or (with win) brings one to the front. Needs control. */
  async windows(id, who, win) {
    const s = this.mine(id, who);
    if (!s.control) throw httpErr(403, 'Control is off', { controlOff: true });
    this.used(s);
    if (win == null) {
      const windows = await this.call('windows');
      this.mine(id, who);
      return { windows };
    }
    if (!Number.isSafeInteger(win)) throw httpErr(400, 'Bad window');
    await this.call('window', { win });
    return { ok: true };
  }

  /** Draws or clears the red outline that shows Jarvis what the phone means. */
  async mark(id, who, area) {
    this.mine(id, who);
    clearTimeout(this.unmark);
    this.marked = !!area;
    if (!area) await this.call('unmark');
    else {
      const [x, y, w, h] = ['x', 'y', 'w', 'h'].map((k) => Number(area[k]));
      if (![x, y, w, h].every((n) => n >= 0 && n <= 1)) throw httpErr(400, 'Bad place');
      await this.call('mark', { x, y, w, h });
    }
    return { ok: true };
  }

  /** Jarvis got the question. It looks at the screen right away; then the outline goes, whatever the phone does. */
  asked() {
    if (!this.marked) return;
    clearTimeout(this.unmark);
    this.unmark = setTimeout(() => {
      this.marked = false;
      this.call('unmark').catch(() => {});
    }, this.markMs);
    this.unmark.unref?.();
  }

  // ---------- ending ----------
  check() {
    const s = this.session;
    if (!s) return;
    if (!this.allowed(s.who)) {
      this.grants.delete(s.key);
      this.stop().catch(() => {});
    } else if (this.now() - s.beatAt > BEAT_MS) this.stop().catch(() => {});
    else if (s.control && this.now() - s.inputAt > CONTROL_IDLE_MS) this.controlOff(s).catch(() => this.kill());
  }

  drop() {
    clearTimeout(this.unmark);
    this.marked = false;
    const s = this.session;
    this.session = null;
    clearInterval(this.watch);
    this.watch = null;
    if (s?.control) this.activity.log(s.who, 'Laptop control off');
  }

  async close(id, who) {
    this.mine(id, who);
    await this.stop();
    return { ok: true };
  }

  /** Ends the helper a while after the last use. A private screen keeps it. */
  rest() {
    clearTimeout(this.linger);
    this.linger = setTimeout(() => !this.session && !this.private && this.child?.kill(), LINGER_MS);
    this.linger.unref?.();
  }

  /** The desktop must not show up by surprise on a screen that was private. */
  lockIfPrivate() {
    if (!this.private) return;
    this.private = false;
    this.activity.log(null, 'Private screen ended, Windows locked');
    Promise.resolve(this.lockFn()).catch((e) => console.error('[live] lock', e.message));
  }

  async stop() {
    this.drop();
    if (!this.child) return;
    this.rest();
    // if it cannot be told to stop, end it: nobody may keep watching or controlling
    await this.call('stop').catch(() => this.kill());
  }

  /** Panic button and shutdown: ends everything at once. */
  kill() {
    clearTimeout(this.linger);
    this.grants.clear();
    this.drop();
    const child = this.child;
    if (!child) return;
    if (!this.private) return void child.kill();
    // told by the closed channel, it locks Windows before the black screen goes away
    this.child = null;
    this.ready = null;
    for (const w of this.waiting.values()) w.reject(httpErr(502, 'The live screen stopped on the laptop'));
    this.waiting.clear();
    child.disconnect();
    this.lockIfPrivate();
    setTimeout(() => child.kill(), 12_000).unref?.();
  }
}
