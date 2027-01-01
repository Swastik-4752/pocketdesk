// Captions for anything that is spoken in a video, made on this computer from
// the sound the speakers play. Runs only while captions are on and needed.
const { spawn } = require("node:child_process");
const path = require("node:path");

class SpeechCaptions {
  constructor({ onCaption, onStatus = () => {}, start = spawn, google = null }) {
    // google: Google's speech-to-text, or null to stay on this computer.
    Object.assign(this, { onCaption, onStatus, start, google });
    this.proc = null;
    this.missing = false;
  }
  // Songs with timed words don't need it, and a paused video is silent.
  want(on, title = "") {
    clearTimeout(this.rest);
    if (on && (title !== this.title || this.off)) {
      this.title = title;
      this.off = false;
      this.show("");
      this.tell();
    }
    if (on) return this.run();
    this.google?.close();
    // A short pause keeps the model loaded.
    this.on = false;
    if (this.proc) this.rest = setTimeout(() => this.stop(), 15000);
    this.show("");
  }
  // The song has its own lyrics, so YouTube's captions are not needed.
  release(title) {
    if (this.off && this.title === title) return;
    this.title = title;
    this.off = true;
    this.google?.close();
    if (this.proc) this.tell();
    else if (this.mine) this.run();
    this.on = false;
    clearTimeout(this.rest);
    if (this.proc) this.rest = setTimeout(() => this.stop(), 15000);
    this.show("");
  }
  // Turned on or off, or not working: from here on the other way.
  use(google) {
    if (this.google !== google) this.google?.close();
    this.google = google;
    this.tell();
  }
  tell() {
    if (this.proc?.stdin?.writable)
      this.proc.stdin.write(JSON.stringify({ title: this.title, off: !!this.off, mine: !!this.mine, cloud: !!this.google }) + "\n");
  }
  run() {
    this.on = true;
    if (this.proc || this.missing || process.platform !== "win32") return;
    const script = path
      .join(__dirname, "helper", "captions.py")
      .replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep);
    const proc = (this.proc = this.start("python", ["-u", script], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
      env: { ...process.env, PYTHONIOENCODING: "utf-8", HF_HUB_OFFLINE: "1" },
    }));
    proc.stdin?.on("error", () => {});
    this.tell();
    proc.on("error", () => this.none());
    proc.on("exit", () => {
      if (this.proc === proc) this.proc = null;
    });
    let rest = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop();
      for (const line of lines) {
        let m;
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        if (m.type === "missing") this.none();
        if (m.type === "unclear" && this.on) this.onStatus("unclear");
        if (m.type === "cc") this.mine = !!m.mine;
        if (m.type === "ready") this.onStatus(m.english ? "english" : "ready");
        if (m.type === "youtube" && this.on) this.show(String(m.text), true);
        if (m.type === "sound" && this.on && !this.off) this.google?.sound(String(m.data));
        if (m.type === "caption" && this.on) this.show(String(m.text));
      }
    });
  }
  none() {
    this.missing = true;
    this.proc = null;
    this.onStatus("missing");
  }
  // inVideo: YouTube already shows these words on the picture.
  show(text, inVideo = false) {
    clearTimeout(this.fade);
    this.onCaption(text, inVideo);
    // Words from a while ago no longer belong to the picture.
    if (text) this.fade = setTimeout(() => this.onCaption(""), 6000);
  }
  stop() {
    clearTimeout(this.rest);
    clearTimeout(this.fade);
    this.on = false;
    this.google?.close();
    const { proc } = this;
    this.proc = null;
    proc?.kill();
  }
}
module.exports = { SpeechCaptions };
