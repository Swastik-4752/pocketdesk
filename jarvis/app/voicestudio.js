const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn } = require("child_process");

const BASE_URL = "http://127.0.0.1:3900";
const APP_EXE = path.join(
  process.env.LOCALAPPDATA || "",
  "Programs",
  "VoiceStudio",
  "VoiceStudio.exe",
);
const DATA_DIR = path.join(process.env.APPDATA || "", "OmniVoice");
const rate = 24000;

// The samples of a WAV file as mono PCM16: 24 kHz for the bar to play, or the
// rate an AI listens at.
function wavToPcm(buf, target = rate) {
  if (buf.toString("latin1", 0, 4) !== "RIFF") throw Error("Not a WAV file.");
  let format, data;
  for (let at = 12; at + 8 <= buf.length; ) {
    const id = buf.toString("latin1", at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    if (id === "fmt ")
      format = {
        kind: buf.readUInt16LE(at + 8),
        channels: buf.readUInt16LE(at + 10),
        rate: buf.readUInt32LE(at + 12),
        bits: buf.readUInt16LE(at + 22),
      };
    // A streamed file can give a wrong size. Stop at the real end.
    if (id === "data") {
      data = buf.subarray(at + 8, Math.min(buf.length, at + 8 + size));
      break;
    }
    at += 8 + size + (size % 2);
  }
  if (!format?.channels || !format.rate || !data) throw Error("Empty audio.");
  const { channels, bits, kind } = format;
  const width = bits / 8;
  if (![16, 32].includes(bits)) throw Error("Unsupported audio.");
  const frames = Math.floor(data.length / (width * channels));
  const sample = (i) => {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      const at = (i * channels + c) * width;
      sum +=
        bits === 16
          ? data.readInt16LE(at) / 32768
          : kind === 3 || kind === 0xfffe
            ? data.readFloatLE(at)
            : data.readInt32LE(at) / 2147483648;
    }
    return sum / channels;
  };
  const count = Math.floor((frames * target) / format.rate);
  const out = Buffer.alloc(count * 2);
  for (let i = 0; i < count; i++) {
    const at = (i * format.rate) / target;
    const low = Math.min(frames - 1, Math.floor(at));
    const high = Math.min(frames - 1, low + 1);
    const value = sample(low) + (sample(high) - sample(low)) * (at - low);
    out.writeInt16LE(
      Math.max(-32768, Math.min(32767, Math.round(value * 32767))),
      i * 2,
    );
  }
  return out;
}

// Speaks with the "Jarvis" voice made in VoiceStudio, through the local
// server it runs on this computer.
class VoiceStudioTTS {
  constructor({
    baseUrl = BASE_URL,
    preferredVoice = "jarvis",
    onChange = () => {},
    exe = APP_EXE,
    dataDir = DATA_DIR,
  } = {}) {
    Object.assign(this, { baseUrl, preferredVoice, onChange, exe, dataDir });
    this.voice = null;
    this.phase = "off";
    this.player = null;
    this.turn = 0;
  }

  installed() {
    return process.platform === "win32" && fs.existsSync(this.exe);
  }
  // VoiceStudio makes this folder when its first-time setup has run.
  setUp() {
    return fs.existsSync(this.dataDir);
  }
  get ready() {
    return this.phase === "ready";
  }
  get label() {
    return {
      ready: "Jarvis voice ready",
      starting: "Starting VoiceStudio…",
      "no-voice": "No voice named Jarvis yet",
      setup: "VoiceStudio needs its first setup",
      stopped: "VoiceStudio is closed",
      missing: "VoiceStudio is not installed",
      off: "Checking…",
    }[this.phase];
  }
  setPhase(phase) {
    if (phase === this.phase) return;
    this.phase = phase;
    this.onChange(phase);
  }

  async listVoices() {
    const res = await fetch(this.baseUrl + "/v1/audio/voices", {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw Error("VoiceStudio: HTTP " + res.status);
    const data = await res.json();
    const list = Array.isArray(data) ? data : data.voices || data.data || [];
    return list.map((v) => ({
      id: String(v.voice_id || v.id || v.name || v),
      name: String(v.name || v.label || v.id || v),
      type: v.type || "",
    }));
  }

  // Only a voice the person made and named Jarvis. The built-in names such
  // as "alloy" are other voices, so they never stand in for it.
  async resolveVoice() {
    const wanted = this.preferredVoice.toLowerCase();
    const own = (await this.listVoices()).filter(
      (v) => v.type !== "openai_alias",
    );
    const named = (test) => own.find((v) => test(v.name.toLowerCase()));
    const match =
      named((n) => n === wanted) ||
      named((n) => n.includes(wanted)) ||
      named((n) => n.includes("arvis"));
    this.voice = match?.id || null;
    return this.voice;
  }

  async check() {
    if (this.closed) return this.phase;
    try {
      this.setPhase((await this.resolveVoice()) ? "ready" : "no-voice");
    } catch {
      this.voice = null;
      const starting = Date.now() < (this.startingUntil || 0);
      this.setPhase(
        starting
          ? "starting"
          : !this.installed()
            ? "missing"
            : !this.setUp()
              ? "setup"
              : "stopped",
      );
    }
    return this.phase;
  }

  // Look for the server from now on, and start VoiceStudio with Jarvis once
  // it has been set up. Its first setup needs the person, so never open that
  // window unasked.
  async watch() {
    await this.check();
    if (this.phase === "stopped") this.launch();
    const next = () => {
      if (this.closed) return;
      this.timer = setTimeout(
        () => this.check().finally(next),
        this.phase === "starting" ? 4000 : 30000,
      );
      this.timer.unref?.();
    };
    next();
  }

  launch() {
    if (!this.installed()) return false;
    const child = spawn(this.exe, [], { detached: true, stdio: "ignore" });
    child.on("error", () => (this.startingUntil = 0));
    child.unref();
    this.startingUntil = Date.now() + 180000;
    this.setPhase("starting");
    clearTimeout(this.timer);
    const poll = () => {
      if (this.closed) return;
      this.timer = setTimeout(
        () => this.check().finally(poll),
        this.phase === "starting" ? 4000 : 30000,
      );
      this.timer.unref?.();
    };
    poll();
    return true;
  }

  get speaking() {
    return !!this.player;
  }
  stop() {
    // Also drops speech that is still being made.
    this.turn++;
    this.player?.kill();
    this.player = null;
  }
  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.stop();
  }

  async synthesize(text) {
    const input = String(text || "").trim().slice(0, 600);
    if (!input || !this.voice) throw Error("The Jarvis voice is not ready.");
    const res = await fetch(this.baseUrl + "/v1/audio/speech", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "tts-1",
        voice: this.voice,
        input,
        response_format: "wav",
      }),
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) throw Error("VoiceStudio: HTTP " + res.status);
    return Buffer.from(await res.arrayBuffer());
  }

  // For a live session: 24 kHz PCM the bar plays, so the microphone's echo
  // cancellation knows about it.
  async pcm(text) {
    return wavToPcm(await this.synthesize(text));
  }

  async speak(text) {
    this.stop();
    const turn = this.turn;
    const wav = await this.synthesize(text);
    if (turn !== this.turn) return true;
    const file = path.join(os.tmpdir(), "jarvis-voice-" + Date.now() + ".wav");
    await fs.promises.writeFile(file, wav);
    if (turn !== this.turn) {
      fs.rm(file, { force: true }, () => {});
      return true;
    }
    return new Promise((resolve, reject) => {
      const player = (this.player = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "(New-Object System.Media.SoundPlayer $env:JARVIS_WAV).PlaySync()",
        ],
        {
          windowsHide: true,
          stdio: "ignore",
          env: { ...process.env, JARVIS_WAV: file },
        },
      ));
      const end = () => {
        const stopped = this.player !== player;
        if (!stopped) this.player = null;
        fs.rm(file, { force: true }, () => {});
        return stopped;
      };
      player.on("exit", (code) => {
        if (end() || !code) resolve(true);
        else reject(Error("The voice could not play."));
      });
      player.on("error", (error) => {
        end();
        reject(error);
      });
    });
  }
}

module.exports = { VoiceStudioTTS, wavToPcm, BASE_URL, APP_EXE };
