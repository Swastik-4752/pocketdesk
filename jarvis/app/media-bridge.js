const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const { Lyrics, parseYouTubeMeta } = require("./lyrics");
const { SongFinder } = require("./album");

// Chrome's own logo stands in for a cover when a page has none. Red on top,
// green to the lower left, yellow to the right, blue in the middle.
function chromeColours(at) {
  const ray = (dx, dy, test) => {
    for (let r = 0.26; r < 0.5; r += 0.02) if (test(...at(0.5 + dx * r, 0.5 + dy * r))) return true;
    return false;
  };
  const [r, g, b] = at(0.5, 0.5);
  return (
    b > r + 60 &&
    b > g + 25 &&
    ray(0, -1, (r, g, b) => r > 170 && r > g + 80 && r > b + 80) &&
    ray(-0.87, 0.5, (r, g, b) => g > 110 && g > r + 60 && g > b + 40) &&
    ray(0.87, 0.5, (r, g, b) => r > 190 && g > 140 && b < 110)
  );
}
function browserLogo(dataUrl) {
  if (!dataUrl) return false;
  try {
    const image = require("electron").nativeImage.createFromDataURL(dataUrl);
    const { width, height } = image.getSize();
    if (!width || Math.abs(width / height - 1) > 0.1) return false;
    const data = image.toBitmap();
    return chromeColours((u, v) => {
      const p = (Math.min(height - 1, Math.floor(v * height)) * width + Math.min(width - 1, Math.floor(u * width))) * 4;
      return [data[p + 2], data[p + 1], data[p]];
    });
  } catch {
    return false;
  }
}

class MediaBridge {
  constructor({ userDataDir, onMedia, onArt, onLevels, onLyrics, onSearch, onCtrl, onStatus }) {
    this.onMedia = onMedia || (() => {});
    this.onArt = onArt || (() => {});
    this.onSearch = onSearch || (() => {});
    this.onLevels = onLevels || (() => {});
    this.onLyrics = onLyrics || (() => {});
    this.onCtrl = onCtrl || (() => {});
    this.onStatus = onStatus || (() => {});
    this.stopped = false;
    this.failures = 0;
    this.lyrics = new Lyrics({ file: path.join(userDataDir, "jarvis-lyrics-cache.json") });
    this.finder = new SongFinder({ lyrics: this.lyrics });
    this.offsetsFile = path.join(userDataDir, "jarvis-lyrics-offsets.json");
    this.offsets = {};
    try {
      this.offsets = JSON.parse(fs.readFileSync(this.offsetsFile, "utf8")) || {};
    } catch {}
    this.proc = null;
    this.buf = "";
    this.lastTrackKey = "";
    this.lastTrackDur = 0;
    this.lookupSeq = 0;
  }

  start() {
    if (this.proc) return;
    if (process.platform !== "win32") return;
    this.stopped = false;
    // Python cannot read files inside the packaged archive.
    const script = path
      .join(__dirname, "helper", "native_helper.py")
      .replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep);
    const started = Date.now();
    try {
      this.proc = spawn("python", ["-u", script], {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch {
      this.proc = null;
      return;
    }
    const proc = this.proc;
    this.buf = "";
    // Writing to a helper that just quit must not crash Jarvis.
    proc.stdin?.on("error", () => {});

    this.proc.stderr?.setEncoding("utf8");
    this.proc.stderr?.on("data", (d) => {
      if (d && d.trim()) console.error("[media-helper]", d.trim());
    });

    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (chunk) => {
      this.buf += chunk;
      this.heardAt = Date.now();
      const lines = this.buf.split(/\r?\n/);
      this.buf = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.type === "media") {
            const data = msg.data || null;
            if (data && data.title) {
              const parsed = parseYouTubeMeta(data.title, data.artist);
              data.displayTitle = parsed.title || data.title;
              data.displayArtist = parsed.artist || data.artist || "";
            }
            const song = this.album && data ? this.finder.at(data.position) : null;
            if (song) {
              data.displayTitle = song.title;
              this.sing(song);
            }
            this.onMedia(data);
            if (data && data.title) {
              const key = `${data.artist || ""}|${data.title}`.toLowerCase();
              const dur = Number(data.duration) || 0;
              const trackChanged = key !== this.lastTrackKey;
              const durFixed =
                !trackChanged &&
                dur > 10 &&
                (this.lastTrackDur <= 10 || Math.abs(dur - this.lastTrackDur) > 15);
              if (trackChanged || durFixed) {
                this.lastTrackKey = key;
                this.lastTrackDur = dur;
                this.search(data, dur, trackChanged);
              }
            } else {
              this.lastTrackKey = "";
              this.lastTrackDur = 0;
              this.lookupSeq++;
              this.album = false;
              this.song = null;
              clearTimeout(this.wait);
              this.busy(false);
              this.onLyrics(null, "");
              this.onArt("", null);
            }
          } else if (msg.type === "art") {
            this.onArt(msg.key, browserLogo(msg.dataUrl) ? null : msg.dataUrl || null);
          } else if (msg.type === "ctrl") {
            this.onCtrl(!!msg.down);
          } else if (msg.type === "log") {
            console.error("[media-helper]", msg.msg);
          } else if (msg.type === "levels" && Array.isArray(msg.v)) {
            this.onLevels(msg.v);
          }
        } catch {}
      }
    });

    // A helper that hangs looks like "no music" forever. It says that it is
    // alive every few seconds, so silence means it must start again.
    this.heardAt = Date.now();
    clearInterval(this.watch);
    this.watch = setInterval(() => {
      if (this.proc === proc && Date.now() - this.heardAt > 25000) proc.kill();
    }, 5000);
    this.watch.unref?.();

    proc.on("exit", (code) => {
      if (this.proc !== proc) return;
      clearInterval(this.watch);
      this.proc = null;
      this.lastTrackKey = "";
      this.onMedia(null);
      this.onCtrl(false);
      if (this.stopped) return;
      // Start again after a crash, but not forever.
      this.failures = Date.now() - started > 60000 ? 1 : this.failures + 1;
      if (this.failures <= 3)
        this.retry = setTimeout(() => this.start(), 2000 * this.failures);
      else
        this.onStatus(
          "Music controls stopped (code " +
            code +
            "). They need the Python packages winrt, numpy and soundcard.",
        );
    });
    proc.on("error", () => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.onStatus("Music controls need Python. Install it, then restart Jarvis.");
    });

    this.send({ cmd: "visualizer", on: true });
  }

  // Captions wait for the lyrics, but not for long.
  busy(on) {
    clearTimeout(this.patience);
    this.onSearch(on);
    if (on) this.patience = setTimeout(() => this.onSearch(false), 12000);
  }
  search(data, dur, changed) {
    const seq = ++this.lookupSeq;
    const { title, artist = "", album = "" } = data;
    clearTimeout(this.wait);
    if (changed) {
      this.album = false;
      this.song = null;
      this.onLyrics(null, this.lastTrackKey);
      this.busy(true);
    }
    const go = async () => {
      const found = await this.finder
        .open({ title, artist, album, duration: dur })
        .catch(() => ({ lines: null }));
      if (this.lookupSeq !== seq) return;
      if (found.tracks) {
        // The next position says which song it is.
        this.album = true;
        return;
      }
      this.onLyrics(found.lines || null, this.lastTrackKey);
      this.busy(false);
    };
    // A video tells its length a moment after its title. Without the length a
    // different recording can be taken for this one.
    if (dur > 10) go();
    else this.wait = setTimeout(go, 3500);
  }
  // One song of an album.
  async sing(song) {
    if (this.song === song) return;
    this.song = song;
    this.onLyrics(null, this.lastTrackKey);
    this.busy(true);
    const lines = await this.finder.track(song);
    if (this.song !== song) return;
    this.onLyrics(lines, this.lastTrackKey);
    this.busy(false);
    const next = this.finder.at(song.end + 1);
    if (next) this.finder.track(next);
  }

  // How far the person moved the captions of this track, kept between plays.
  get offset() {
    return Number(this.offsets[this.lastTrackKey]) || 0;
  }
  set offset(seconds) {
    const key = this.lastTrackKey;
    if (!key) return;
    delete this.offsets[key];
    if (seconds) this.offsets[key] = seconds;
    const keys = Object.keys(this.offsets);
    for (const old of keys.slice(0, Math.max(0, keys.length - 300)))
      delete this.offsets[old];
    try {
      fs.writeFileSync(this.offsetsFile, JSON.stringify(this.offsets));
    } catch {}
  }

  send(obj) {
    if (!this.proc || this.proc.killed || !this.proc.stdin.writable) return;
    try {
      this.proc.stdin.write(JSON.stringify(obj) + "\n");
    } catch {}
  }

  playPause() {
    this.send({ cmd: "play_pause" });
  }
  next() {
    this.send({ cmd: "next" });
  }
  prev() {
    this.send({ cmd: "prev" });
  }
  seek(seconds) {
    if (Number.isFinite(seconds)) this.send({ cmd: "seek", seconds });
  }
  volumeUp() {
    this.send({ cmd: "vol_up" });
  }
  volumeDown() {
    this.send({ cmd: "vol_down" });
  }
  volumeMute() {
    this.send({ cmd: "vol_mute" });
  }
  setEqPreset(preset) {
    this.send({ cmd: "eq_preset", preset });
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    clearTimeout(this.wait);
    clearTimeout(this.patience);
    clearInterval(this.watch);
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {}
      this.proc = null;
    }
  }
}

module.exports = { MediaBridge, chromeColours };
