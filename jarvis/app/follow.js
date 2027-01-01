// Finds which line of untimed lyrics is being sung, from the captions. The
// captions may be in Hindi letters and the lyrics in English ones, so words
// are compared by their consonants only.
const LETTERS = {
  क: "k", ख: "k", ग: "g", घ: "g", ङ: "n", च: "c", छ: "c", ज: "j", झ: "j", ञ: "n",
  ट: "t", ठ: "t", ड: "d", ढ: "d", ण: "n", त: "t", थ: "t", द: "d", ध: "d", न: "n",
  प: "p", फ: "f", ब: "b", भ: "b", म: "m", य: "", र: "r", ल: "l", ळ: "l", व: "v",
  श: "s", ष: "s", स: "s", ह: "h", "ं": "n", "ँ": "n",
};
function sound(word) {
  let s = String(word).toLowerCase().normalize("NFD");
  // ज़ is z, ड़ is r and फ़ is f; English letters write them that way.
  s = s.replace(/ज़/g, "j").replace(/[डढ]़/g, "r").replace(/़/g, "");
  s = [...s].map((c) => LETTERS[c] ?? c).join("");
  s = s
    .replace(/[^a-z]/g, "")
    .replace(/chh?/g, "c")
    .replace(/sh/g, "s")
    .replace(/ph/g, "f")
    .replace(/([kgjtdbc])h/g, "$1")
    .replace(/[qx]/g, "k")
    .replace(/z/g, "j")
    .replace(/w/g, "v");
  const first = /^[aeiouy]/.test(s) ? "a" : "";
  s = s.replace(/[aeiouy]/g, "").replace(/(.)\1+/g, "$1");
  // A nasal sound is written in one of them and left out in the other.
  s = s.replace(/n(?=.)|(?<=.)n$/g, "").replace(/(?<=.)h/g, "");
  return s || first;
}
const words = (text) =>
  String(text || "").split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean).map(sound).filter(Boolean);

class Follower {
  constructor(lines) {
    this.lines = lines.map((l) => words(l.text));
    this.at = -1;
  }
  // The line being sung, or -1 when nothing fits well enough.
  hear(caption) {
    const said = words(caption).slice(-12);
    let best = -1,
      top = 0;
    this.lines.forEach((line, i) => {
      if (line.length < 2) return;
      const { count, weight, end } = common(line, said);
      const whole = line.reduce((n, w) => n + size(w), 0);
      if (count < 2 || weight < 2 || weight / whole < 0.55) return;
      const near = this.at >= 0 && i >= this.at && i <= this.at + 3 ? 0.25 : 0;
      // The caption still holds the lines before. The newest words count most.
      const score = weight / whole + ((end + 1) / said.length) * 0.8 + near;
      if (score > top + 0.001) [best, top] = [i, score];
    });
    if (best >= 0) this.at = best;
    return best;
  }
}
// Short words such as "ka" and "to" fit nearly everywhere.
const size = (w) => (w.length > 1 ? 1 : 0.4);
// The longest run of words both have in the same order.
function common(line, said) {
  let row = said.map(() => null);
  const better = (a, b) => (!a ? b : !b ? a : b.weight > a.weight + 1e-9 ? b : a);
  for (const w of line) {
    const next = [];
    said.forEach((s, j) => {
      let v = better(row[j], next[j - 1]);
      if (s === w) {
        const p = row[j - 1];
        v = better(v, { count: (p?.count || 0) + 1, weight: (p?.weight || 0) + size(w), end: j });
      }
      next[j] = v;
    });
    row = next;
  }
  return row.at(-1) || { count: 0, weight: 0, end: -1 };
}
module.exports = { Follower, sound };
