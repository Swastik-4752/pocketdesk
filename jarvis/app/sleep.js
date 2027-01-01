// Sleep mode: Jarvis closes itself when nobody has used it for a while. The
// small key helper stays (key_watch.py), so the on/off key or the phone opens
// it again.
const choices = [0, 5, 10, 30, 60];
const minutes = (value) => (choices.includes(value) ? value : 10);

class Sleeper {
  // `after` gives the minutes, 0 for never. `inUse` is true while Jarvis works,
  // listens, plays music or shows its window.
  constructor({ after, inUse, sleep, now = Date.now }) {
    Object.assign(this, { after, inUse, sleep, now, used: now() });
  }
  touch() {
    this.used = this.now();
  }
  check() {
    if (this.inUse()) return this.touch();
    const after = minutes(this.after());
    if (!after || this.now() - this.used < after * 60000) return;
    this.stop();
    this.sleep();
  }
  start(every = 20000) {
    this.stop();
    this.touch();
    this.timer = setInterval(() => this.check(), every);
  }
  stop() {
    clearInterval(this.timer);
  }
}
module.exports = { Sleeper, choices, minutes };
