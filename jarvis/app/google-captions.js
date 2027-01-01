// Words for the sound of a video, from Google's live speech-to-text. Used only
// when the person allowed it, and only for a video without captions of its
// own. Sends what the speakers play, never the microphone.
const model = "gemini-transcribe-live-1";
const address =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=";

class GoogleCaptions {
  constructor({ key, onText, onFail = () => {}, open = (url) => new (require("ws"))(url), now = Date.now }) {
    Object.assign(this, { key, onText, onFail, open, now });
    this.ws = null;
    this.ready = false;
    this.waiting = [];
    this.failures = 0;
    this.until = 0;
  }
  // One quarter second of 16 kHz mono PCM16, as base64.
  sound(data) {
    if (this.now() < this.until) return;
    if (!this.ws) this.connect();
    if (!this.ready) {
      // What was said while connecting is still worth two seconds.
      this.waiting.push(data);
      if (this.waiting.length > 8) this.waiting.shift();
      return;
    }
    // On a slow line old sound is worth nothing.
    if (this.ws.bufferedAmount > 256 * 1024) return;
    this.send({ realtimeInput: { audio: { data, mimeType: "audio/pcm;rate=16000" } } });
  }
  send(message) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(message));
  }
  connect() {
    const key = this.key();
    if (!key) return this.fail("no key");
    const ws = (this.ws = this.open(address + encodeURIComponent(key)));
    this.ready = false;
    const mine = () => this.ws === ws;
    ws.on("open", () => {
      if (mine())
        this.send({
          setup: {
            model: "models/" + model,
            generationConfig: { responseModalities: ["TEXT"] },
            inputAudioTranscription: { languageCodes: [] },
          },
        });
    });
    ws.on("message", (raw) => {
      if (!mine()) return;
      let m;
      try {
        m = JSON.parse(raw);
      } catch {
        return;
      }
      if (m.setupComplete) {
        this.ready = true;
        for (const data of this.waiting.splice(0)) this.sound(data);
      }
      const c = m.serverContent;
      const text = (c?.interimInputTranscription?.text || c?.inputTranscription?.text || "")
        .replace(/\s+/g, " ")
        .trim();
      if (text) {
        this.failures = 0;
        this.onText(text.slice(-220));
      }
      // A session lasts ten minutes. The next sound opens another one.
      if (m.goAway) this.close();
    });
    ws.on("error", () => {});
    ws.on("close", (code) => {
      if (!mine()) return;
      const worked = this.ready;
      this.ws = null;
      this.ready = false;
      if (!worked) this.fail("closed " + code);
    });
  }
  // Refused, out of quota or offline: wait longer each time.
  fail(reason) {
    this.ws = null;
    this.waiting = [];
    this.failures++;
    this.until = this.now() + Math.min(600000, 5000 * 3 ** this.failures);
    if (this.failures === 2) this.onFail(reason);
  }
  close() {
    const { ws } = this;
    this.ws = null;
    this.ready = false;
    this.waiting = [];
    try {
      ws?.close();
    } catch {}
  }
}
module.exports = { GoogleCaptions };
