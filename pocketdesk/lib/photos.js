import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { httpErr, randomToken } from './util.js';

const TYPES = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'avif', 'dng', 'mp4', 'mov', 'm4v', '3gp', 'webm', 'mkv']);
const MAX_CHECK = 500;
const COPIES = 9; // "IMG_1.jpg", "IMG_1 (2).jpg", ... when another photo has the same name

const tidy = (s) => String(s || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');

/**
 * Photo backup: copies of the phone's photos in "Pictures\Phone photos\<phone>\<year-month>". It only ever adds files:
 * nothing is replaced, and nothing is deleted on either side.
 */
export class Photos {
  constructor(cfg, { files, activity, home = process.env.POCKETDESK_HOME || os.homedir(), logMs = 8000 }) {
    Object.assign(this, { cfg, files, activity, logMs });
    this.base = path.resolve(cfg.photosDir || path.join(home, 'Pictures', 'Phone photos'));
    this.waiting = new Map(); // phone name -> { who, count, timer }
  }

  /** One phone's folder: absolute path, and where it is in Files (null when that folder is not shared). */
  place(who) {
    const name = tidy(who?.kind === 'device' ? who.device.name : 'Laptop') || 'Phone';
    const dir = path.join(this.base, /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? `${name} phone` : name);
    let at = null;
    try {
      at = this.files.locate(dir);
    } catch {
      /* not inside a shared folder */
    }
    return { dir, at };
  }

  static clean({ name, size, at }) {
    const n = tidy(path.basename(String(name || '').replace(/\\/g, '/')));
    const ext = path.extname(n).slice(1).toLowerCase();
    if (!n || !TYPES.has(ext)) throw httpErr(400, 'Only photos and videos can be backed up');
    const when = Number(at);
    const d = new Date(Number.isFinite(when) && when > 0 && when < Date.now() + 864e5 ? when : Date.now());
    return { name: n.slice(-150), size: Number(size), at: d, month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` };
  }

  /** { have: true } when this very photo is there, else the free path for it. */
  async spot(dir, f) {
    const ext = path.extname(f.name);
    const stem = f.name.slice(0, -ext.length);
    for (let n = 1; n <= COPIES; n++) {
      const abs = path.join(dir, f.month, n === 1 ? f.name : `${stem} (${n})${ext}`);
      const st = await fsp.stat(abs).catch(() => null);
      if (!st) return { abs };
      if (st.size === f.size) return { have: true };
    }
    throw httpErr(409, `Too many different photos called ${f.name}`);
  }

  /** Which of these are not on the laptop yet: their places in the list. */
  async missing(who, list) {
    if (!Array.isArray(list) || list.length > MAX_CHECK) throw httpErr(400, `Ask about at most ${MAX_CHECK} photos at once`);
    const { dir } = this.place(who);
    const out = [];
    for (let i = 0; i < list.length; i++) {
      let f;
      try {
        f = Photos.clean(list[i] || {});
      } catch {
        continue; // not a photo: nothing to send
      }
      if (!(await this.spot(dir, f)).have) out.push(i);
    }
    return { missing: out, max: this.cfg.maxUploadBytes };
  }

  async add(who, info, stream) {
    const f = Photos.clean(info);
    if (!Number.isInteger(f.size) || f.size <= 0) throw httpErr(400, 'The size of the photo is missing');
    if (f.size > this.cfg.maxUploadBytes) throw httpErr(413, `Larger than ${Math.round(this.cfg.maxUploadBytes / 1048576)} MB`);
    const { dir } = this.place(who);
    await fsp.mkdir(path.join(dir, f.month), { recursive: true });
    if ((await this.spot(dir, f)).have) {
      stream.resume?.();
      return { ok: true, have: true };
    }
    const tmp = path.join(dir, f.month, `.pocketdesk-${randomToken(6)}.upload`);
    let seen = 0;
    const count = new Transform({
      transform(chunk, _e, cb) {
        seen += chunk.length;
        cb(seen > f.size ? httpErr(400, 'The photo is larger than it said') : null, chunk);
      },
    });
    try {
      await pipeline(stream, count, fs.createWriteStream(tmp));
      if (seen !== f.size) throw httpErr(400, 'The photo did not arrive completely');
      await fsp.utimes(tmp, f.at, f.at);
      const { abs, have } = await this.spot(dir, f);
      if (have) return { ok: true, have: true };
      await fsp.rename(tmp, abs);
    } finally {
      await fsp.rm(tmp, { force: true }).catch(() => {});
    }
    this.count(who);
    return { ok: true };
  }

  /** One line in the activity log for a whole batch, not one for each photo. */
  count(who) {
    const key = who?.kind === 'device' ? who.device.id : 'laptop';
    const w = this.waiting.get(key) || { count: 0 };
    w.count++;
    clearTimeout(w.timer);
    w.timer = setTimeout(() => {
      this.waiting.delete(key);
      this.activity?.log(who, 'Backed up photos', `${w.count}`);
    }, this.logMs);
    w.timer.unref?.();
    this.waiting.set(key, w);
  }
}
