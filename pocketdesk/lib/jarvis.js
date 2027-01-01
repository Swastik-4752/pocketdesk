import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { httpErr, readJson } from './util.js';

const MAX_REPLY = 2 * 1024 * 1024;

/**
 * Talks to the Jarvis voice assistant on this laptop. Jarvis listens on a private Windows pipe (never on the
 * network) and writes the pipe's name and a secret to its own folder at each start. Phones only reach this
 * through PocketDesk, so pairing, the Tailscale login check and the PIN lock all apply.
 */
export class Jarvis {
  constructor(cfg, { linkFile, spawnFn = spawn } = {}) {
    this.dir = cfg.jarvisDir ? path.resolve(cfg.jarvisDir) : null;
    this.linkFile = linkFile || path.join(process.env.APPDATA || '', 'Jarvis', 'phone-link.json');
    this.spawnFn = spawnFn;
    this.startedAt = 0;
    this.openMs = 40_000;
  }

  launcher() {
    const file = this.dir && path.join(this.dir, 'Start Jarvis.vbs');
    // copied but never installed ("npm ci"): starting it could only fail
    const bare = file && fs.existsSync(path.join(this.dir, 'package.json')) && !fs.existsSync(path.join(this.dir, 'node_modules'));
    return file && !bare && fs.existsSync(file) ? file : null;
  }

  /** Whether Jarvis is open, without talking to it (that would count as using it). */
  awake() {
    const pid = readJson(this.linkFile, null)?.pid;
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  }

  async state() {
    try {
      const state = await this.call('GET', '/state');
      this.startedAt = 0;
      return { running: true, ...state };
    } catch (e) {
      if (!e.extra?.jarvisOff) throw e;
      return { running: false, canStart: !!this.launcher(), starting: Date.now() - this.startedAt < 40_000 };
    }
  }

  /** Passes on a request. Jarvis closes itself when it is not used, so it is opened first when needed. */
  async say(text) {
    if (!(await this.state()).running) {
      if (!this.launcher()) return this.call('POST', '/say', { text });
      await this.start();
    }
    for (const end = Date.now() + this.openMs; ; await new Promise((r) => setTimeout(r, 400))) {
      try {
        return await this.call('POST', '/say', { text });
      } catch (e) {
        // still opening: the pipe is not there yet, or the rest of Jarvis is not ready
        if (!(e.extra?.jarvisOff || /still starting/i.test(e.message)) || Date.now() > end) throw e;
      }
    }
  }

  /** Opens Jarvis on the laptop. The path comes from config.json, never from the phone. */
  async start() {
    const file = this.launcher();
    if (!file) throw httpErr(409, 'Jarvis is not installed: run "npm ci" once in the jarvis folder on the laptop');
    if ((await this.state()).running) return { ok: true };
    if (Date.now() - this.startedAt < 15_000) return { ok: true };
    this.startedAt = Date.now();
    const child = this.spawnFn('wscript.exe', [file], {
      cwd: this.dir, detached: true, stdio: 'ignore', windowsHide: true,
      env: { ...process.env, JARVIS_QUIET: '1' }, // without its window: the person is at the phone
    });
    child.on?.('error', () => (this.startedAt = 0));
    child.unref?.();
    return { ok: true };
  }

  call(method, url, body) {
    const off = () => httpErr(503, 'Jarvis is not open on the laptop', { jarvisOff: true });
    const link = readJson(this.linkFile, null);
    // only ever a local pipe: a changed file must not send requests anywhere else
    if (!link?.secret || !String(link.pipe).startsWith('\\\\.\\pipe\\jarvis-phone-')) return Promise.reject(off());
    return new Promise((resolve, reject) => {
      const text = body ? JSON.stringify(body) : '';
      const req = http.request({
        socketPath: link.pipe, method, path: url, timeout: 25_000,
        headers: { host: 'jarvis', 'x-jarvis-secret': link.secret, 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) },
      }, (res) => {
        const parts = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size > MAX_REPLY) return req.destroy(new Error('too large'));
          parts.push(c);
        });
        res.on('error', () => reject(off()));
        res.on('end', () => {
          let data;
          try {
            data = JSON.parse(Buffer.concat(parts).toString('utf8'));
          } catch {
            return reject(httpErr(502, 'Jarvis sent an answer PocketDesk does not understand'));
          }
          if (res.statusCode === 200) return resolve(data);
          // 401 here is Jarvis refusing PocketDesk, not this phone being unpaired
          const status = [400, 409, 413].includes(res.statusCode) ? res.statusCode : 502;
          reject(httpErr(status, data.error || 'Jarvis could not do that'));
        });
      });
      req.on('timeout', () => req.destroy(Object.assign(new Error('slow'), { slow: true })));
      req.on('error', (e) => reject(e.slow ? httpErr(504, 'Jarvis did not answer in time') : off()));
      req.end(text);
    });
  }
}
