// What a YouTube video says about its music: the songs of an album with their
// start times, and the name and singers of a single song. The search for
// lyrics needs these when the title of the video is not the name of a song.
const { execFile } = require("node:child_process");
const path = require("node:path");

const stamp = /(?:^|[\s([])((?:\d{1,2}:)?\d{1,2}:\d{2})(?=$|[\s)\]\-–—:|.])/;
const seconds = (text) => text.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
const tidy = (text) =>
  text
    .replace(/^[\s\-–—:|.)\]#►▶]+|[\s\-–—:|([]+$/g, "")
    .replace(/^\d{1,2}[.)]\s+/, "")
    .trim();
const plain = (text) =>
  String(text).toLowerCase().normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

// "Song - Main Aur Tu" and the lines about it below.
function credits(description) {
  const songs = [];
  let song = null;
  for (const line of String(description || "").split("\n")) {
    const m = /^\W*(songs?|track|title|singers?|vocals?|vocalists?|artists?|music|composers?|music composed[^:–-]*)(?:\s*(?:name|title|by|director))*\s*[:\-–—]+\s*(.+)$/i.exec(line.trim());
    if (!m) continue;
    const what = m[1].toLowerCase(),
      text = m[2].trim();
    if (/^(song|songs|track|title)$/.test(what)) songs.push((song = { title: text, names: [] }));
    else if (song && song.names.length < 4) song.names.push(text);
  }
  return songs;
}
function tracks(description, duration) {
  const found = [];
  for (const line of String(description || "").split("\n")) {
    const m = stamp.exec(line);
    if (!m) continue;
    const title = tidy(line.replace(m[1], " ").replace(/\(\s*\)|\[\s*\]/g, " "));
    if (title) found.push({ start: seconds(m[1]), title });
  }
  // A list in order from the beginning. Anything else is not a track list.
  const list = found.filter((t, i) => !i || t.start > found[i - 1].start);
  if (list.length < 3 || list.length < found.length * 0.8 || list[0].start > 90) return [];
  const about = credits(description);
  return list.map((t, i) => {
    const want = plain(t.title);
    const song = about.find((s) => {
      const name = plain(s.title);
      return name.length > 2 && (want.includes(name) || name.includes(want));
    });
    return { ...t, end: list[i + 1]?.start ?? (duration || t.start + 300), names: song?.names || [] };
  });
}

// The address of the video, from the browser window that shows it.
const idOf = (title) =>
  new Promise((resolve) => {
    if (process.platform !== "win32") return resolve("");
    const script = path
      .join(__dirname, "helper", "youtube_cc.py")
      .replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep);
    execFile(
      "python",
      [script, "--id", title],
      { windowsHide: true, timeout: 8000, env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" } },
      (error, out) => resolve(/^[\w-]{11}$/.test(String(out).trim()) ? String(out).trim() : ""),
    );
  });
async function description(id, request = fetch) {
  const res = await request("https://www.youtube.com/watch?v=" + id, {
    headers: { "Accept-Language": "en" },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) return "";
  const m = /"shortDescription":"((?:[^"\\]|\\.)*)"/.exec(await res.text());
  return m ? JSON.parse('"' + m[1] + '"') : "";
}

// Finds the lyrics of whatever is sung, one video at a time.
class SongFinder {
  constructor({ lyrics, about = async (title) => {
    const id = await idOf(title);
    return id ? description(id) : "";
  } }) {
    Object.assign(this, { lyrics, about });
    this.video = null;
  }
  // The whole video: { lines } for one song or { tracks } for an album.
  async open({ title, artist, album, duration }) {
    const video = (this.video = { title, tracks: [], found: new Map() });
    const many =
      duration > 600 &&
      /\b(?:album|jukebox|juke box|mashup|non ?stop|songs|hits|collection|playlist|mixtape|best of)\b/i.test(title);
    const long = duration > 600;
    let lines = many ? null : await this.lyrics.find({ title, artist, album, duration });
    const timed = (l) => !!(l?.length && !l[0].plain);
    if (timed(lines)) return { lines };
    const text = await this.about(title).catch(() => "");
    if (this.video !== video) return { lines: null };
    if (long) {
      video.tracks = tracks(text, duration);
      if (video.tracks.length) return { tracks: video.tracks };
    }
    if (!long) {
      const [song] = credits(text);
      if (song) {
        const found = await this.lyrics.find({
          title: [song.title, ...song.names].join(" | "),
          artist: "",
          duration,
        });
        if (timed(found) || !lines) lines = found;
      }
    }
    return { lines };
  }
  at(position) {
    return this.video?.tracks.find((t) => position >= t.start && position < t.end) || null;
  }
  // Lyrics of one song in an album, with times that count from the video.
  async track(track) {
    const video = this.video;
    if (!video.found.has(track))
      video.found.set(
        track,
        this.lyrics
          .find({
            title: [track.title, ...track.names, video.title.split("|")[0]].join(" | "),
            artist: "",
            duration: track.end - track.start,
          })
          .then((lines) => lines?.map((l) => (l.plain ? l : { ...l, t: l.t + track.start })) || null)
          .catch(() => null),
      );
    return video.found.get(track);
  }
}
module.exports = { SongFinder, tracks, credits };
