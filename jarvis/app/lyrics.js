// Time-synced lyrics from LRCLIB (https://lrclib.net, free, no key).
// Built for YouTube, Hindi, Urdu, Marathi, English, and Nusrat Fateh Ali Khan / Qawwali tracks.
// Preserves Unicode combining marks (\p{M}), extracts real artist/title from messy YouTube titles,
// detects music/instrumental breaks, and strictly rejects unrelated songs.
const fs = require('fs');
const { sound } = require('./follow');

const API = 'https://lrclib.net/api';
const HEADERS = { 'User-Agent': 'JarvisDesktop/1.0 (personal Windows overlay)' };
const MISS_TTL = 6 * 60 * 60 * 1000;

const CHANNEL_NOISE =
  /\b(?:oriental star agencies(?: ltd)?|osa(?: worldwide)?|hi[- ]?tech islamic|hi[- ]?tech music|t[- ]?series|sony music(?: india)?|zee music(?: company)?|yrf|yash raj|tips(?: official)?|speed records|coke studio|saregama|shemaroo|times music|desi melodies|white hill|record label|music india|official|vevo|topic|records|entertainment|studio|production|productions|islamic|qawwali|qawali)\b/i;

const TITLE_NOISE_TAG =
  /\s*[([{【][^)\]}】]*(official|video|audio|lyric|lyrical|lyrics|visuali[sz]er|hd|4k|8k|mv|remaster(ed)?|live|explicit|full song|full video|music video|from|slowed|reverb|lofi|lo-fi|status|whatsapp|song|movie|film|ost|cover|unplugged|version|remix|ft\.?|feat\.?|qawwali|qawali|original|complete|part|vol|session|concert)[^)\]}】]*[)\]}】]/gi;

function expandAliases(s) {
  return String(s || '')
    .replace(/\bN\.?F\.?A\.?K\.?\b/gi, 'Nusrat Fateh Ali Khan')
    .replace(/\bUstad\s+/gi, '')
    .replace(/\bPt\.?\s+/gi, '')
    .replace(/\bRahat\s+Fateh\s+Ali\s+Khan\b/gi, 'Rahat Fateh Ali Khan');
}

function clean(s) {
  return expandAliases(s)
    .replace(TITLE_NOISE_TAG, '')
    .replace(/\s*\|.*$/, '')
    .replace(/\s+(ft\.?|feat\.?|featuring)\s.*$/i, '')
    .replace(/\s*[-–—]\s*(official|full|lyrical|video|audio|song|music|topic|remix|lofi|lo-fi|cover|unplugged|qawwali|qawali|original|complete|live).*$/i, '')
    .replace(/\b(?:official|lyrical|full|original|video|audio|hd|4k|8k|qawwali|qawali|live in [a-z ]+|with lyrics|mix\s*[-–—]?)\b/gi, ' ')
    .replace(/\s*[-–—]\s*topic$/i, '')
    .replace(/vevo$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isChannelNoise(s) {
  const txt = String(s || '').trim();
  if (!txt) return true;
  if (/^mix\s*[-–—]/i.test(txt)) return true;
  return CHANNEL_NOISE.test(txt) && !/nusrat|rahat|arijit|shreya|atif|ali zafar|hamza|zain/i.test(txt);
}

const SINGERS =
  /\b(?:nusrat fateh ali khan|rahat fateh ali khan|arijit singh|shreya ghoshal|atif aslam|sonu nigam|lata mangeshkar|kishore kumar|abida parveen|sabri brothers|aziz mian)\b/i;
// "Song    Singer    Lyrics in Description": spaces keep the parts apart, or
// nothing but the singer's name does.
function separate(title) {
  let t = title
    .replace(/\s{2,}|\s*_{2,}\s*/g, ' | ')
    // A part that only says there are lyrics is no name of anything.
    .split(/\s*\|\s*/)
    .filter((p) => p && !/^(?:(?:with|full|urdu|hindi|punjabi|english|roman|best|video|official|and|&|\+)\s+)*(?:lyrics?|lyrical)(?:\s+(?:video|song))?$/i.test(p))
    .join(' | ')
    .replace(/[\s|,-]*\b(?:with |full )?lyrics? (?:in|are in|is in) (?:the )?(?:description|desc)\b.*$/i, '')
    .trim();
  const m = SINGERS.exec(t);
  if (m && !/[|]|\s[-–—]\s/.test(t)) {
    const before = t.slice(0, m.index).replace(/\s+(?:by|ft\.?|feat\.?)\s*$/i, '').trim();
    const after = t.slice(m.index + m[0].length).trim();
    const song = before.split(/\s+/).length >= 2 ? before : after;
    if (song.split(/\s+/).length >= 2 && !/^[([]/.test(song)) t = `${song} | ${m[0]}`;
  }
  return t;
}

// Cleanly extract { title, artist, isQawwali } from messy YouTube titles & channel names.
function parseYouTubeMeta(rawTitle, rawArtist) {
  const full = separate(expandAliases(rawTitle || '').trim());
  // "Singer official" is the singer's channel.
  const smtcArtist = expandAliases(rawArtist || '')
    .trim()
    .replace(/(?<=\S\s+\S.*)\s+official(?:\s+channel)?$/i, '');
  const isQawwali = /\b(?:qawwali|qawali|nusrat fateh ali khan|nfak|ghazal|kalam|sufiana)\b/i.test(
    full + ' ' + smtcArtist,
  );

  let artist = isChannelNoise(smtcArtist) ? '' : smtcArtist;
  let title = '';
  // Everything else named in the title: singers, but also films and seasons.
  // Good enough to recognise the right song by, not to show as the artist.
  let people = '';

  // Split by pipes first: e.g. "Mere Rashke Qamar | Nusrat Fateh Ali Khan | Qawwali"
  const pipes = full.split(/\s*\|\s*/).map((p) => p.replace(TITLE_NOISE_TAG, '').trim()).filter(Boolean);
  const meaningful = pipes.filter((p) => !isChannelNoise(p) && p.length >= 2);
  if (meaningful.length) {
    title = meaningful[0];
    people = meaningful.slice(1).join(' ');
    if (!artist && meaningful.length >= 2) {
      // Pick segment containing known singer or second segment
      const singerSeg = meaningful.find((p, i) => i > 0 && /nusrat|rahat|hamza|zain|arijit|shreya|atif|sonu|lata|kishore|sajjad|abida|sabri|aziz/i.test(p));
      if (singerSeg) artist = singerSeg.split(/\s+[x&×,]\s+/i)[0].trim();
    }
  } else {
    title = full;
  }

  // Handle "Artist - Song" or "Song - Artist - ChannelNoise".
  const dash = title
    .split(/\s+[-–—]\s+/)
    .map((p) => p.replace(TITLE_NOISE_TAG, '').trim())
    .filter((p) => p && !isChannelNoise(p));
  if (dash.length >= 2) {
    const aKnown = /nusrat fateh ali khan|rahat fateh ali khan|arijit|shreya|atif|sonu|abida|sabri/i.test(dash[0]);
    const bKnown = /nusrat fateh ali khan|rahat fateh ali khan|arijit|shreya|atif|sonu|abida|sabri/i.test(dash[1]);
    if (aKnown && !bKnown) {
      artist = dash[0];
      title = dash.slice(1).join(' ');
    } else if (bKnown && !aKnown) {
      artist = dash[1];
      title = dash[0];
    } else if (!artist) {
      // Default YouTube format: Artist - Song
      artist = dash[0];
      title = dash.slice(1).join(' ');
    }
  } else if (dash.length === 1) {
    title = dash[0];
  }

  // If Nusrat is mentioned anywhere in the raw title/artist, force artist cleanly.
  if (!artist && /nusrat fateh ali khan/i.test(full + ' ' + smtcArtist)) {
    artist = 'Nusrat Fateh Ali Khan';
  }

  // A known singer named in the title is the artist, not whoever uploaded it.
  const singer = SINGERS.exec(full)?.[0];
  if (singer && !SINGERS.test(artist)) artist = singer;

  title = clean(title).replace(/^["'“”]+|["'“”]+$/g, '').trim();
  artist = artist.replace(/\s*[-–—]\s*topic$/i, '').replace(/vevo$/i, '').replace(/\s+/g, ' ').trim();

  return {
    raw: full,
    // Films, songs and singers share one title: "Film - Song | Singer". Each
    // part may be the name of the song.
    parts: [...new Set(
      full
        .split(/\s*[|:]\s*|\s+[-–—]\s+/)
        .map((p) => clean(p).replace(/^["'“”]+|["'“”]+$/g, '').trim())
        .filter((p) => p.length >= 4 && !isChannelNoise(p)),
    )].slice(0, 4),
    title: title || clean(rawTitle),
    artist,
    people: artist ? '' : people,
    isQawwali,
  };
}

// Keep \p{M} so Devanagari (Hindi/Marathi) matras and Urdu combining marks stay intact!
function norm(s) {
  return clean(s)
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

function tokens(s) {
  return new Set(norm(s).split(' ').filter((w) => w.length >= 2));
}

function overlapScore(a, b) {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.size || !tb.size) return 0;
  let common = 0;
  for (const w of ta) if (tb.has(w)) common++;
  return common / Math.max(ta.size, tb.size);
}

function phonetic(s) {
  return norm(s)
    .replace(/aa+/g, 'a')
    .replace(/ee+/g, 'i')
    .replace(/oo+/g, 'u')
    .replace(/ei/g, 'ai')
    .replace(/ey/g, 'i')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/ph/g, 'f')
    .replace(/sh/g, 's')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/q/g, 'k')
    .replace(/w/g, 'v')
    // "Nahin" and "Nahi", "Main" and "Mai": the n is only a nasal sound.
    .replace(/in\b/g, 'i');
}

// "Akhiyan Udeek Dian", "Akhian Udeekdian" and "Akhiyan Udeek Diyan" are one
// title: words are joined differently and a y is often left out.
const joined = (s) => phonetic(s).replace(/(?<=[aeiou])y(?=[aeiou])/g, '').replace(/\s+/g, '');

const URDU_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const HINDI_OR_LATIN = /[\u0900-\u097Fa-zA-Z]/g;

function isUrduScript(text) {
  const s = String(text || '');
  const urdu = (s.match(URDU_SCRIPT) || []).length;
  if (urdu < 4) return false;
  const hiOrEn = (s.match(HINDI_OR_LATIN) || []).length;
  return urdu > hiOrEn * 0.5;
}

function candidateScore(item, wantedTitle, wantedArtist, duration, { isQawwali = false, raw = '' } = {}) {
  if (!item) return -1;
  if (!item.instrumental && !item.syncedLyrics && !item.plainLyrics) return -1;
  // Never pick Arabic/Urdu-script lyrics; prefer Hindi (Devanagari) or English/Romanized.
  const sample = item.syncedLyrics || item.plainLyrics || '';
  if (sample && isUrduScript(sample)) return -1;

  const rTitle = norm(item.trackName || item.name || '');
  const rArtist = norm(item.artistName || '');
  const wTitle = norm(wantedTitle);
  const wArtist = norm(wantedArtist);
  if (!rTitle || !wTitle) return -1;

  // Spelled by ear: "Mubarak Tumhe" and "Mubarik Tumhen". Three words or more
  // with the same consonants in the same order are the same title.
  const heard = (x) => x.split(' ').map(sound).join(' ');
  const sameSound =
    wTitle.split(' ').length >= 3 && /[a-z]{2}.* .*[a-z]{2}/.test(heard(wTitle)) && heard(rTitle) === heard(wTitle);
  const titleExact = sameSound || rTitle === wTitle || phonetic(rTitle) === phonetic(wTitle) ||
    (joined(wTitle).length >= 8 && joined(rTitle) === joined(wTitle));
  const titleContains =
    // Whole words: "Tere Bin" is not in "Tere Bina Zindagi Se".
    (rTitle.length >= 4 && ` ${wTitle} `.includes(` ${rTitle} `)) ||
    (wTitle.length >= 4 && ` ${rTitle} `.includes(` ${wTitle} `));
  // "Tere Bin Nahi Lagda Dil Mera Dholna" is "Tere Bin Nahin Lagda" with the
  // next words of the song behind it.
  const pr = phonetic(rTitle);
  const startsWith = pr.split(' ').length >= 3 && `${phonetic(wTitle)} `.startsWith(`${pr} `);
  const titleOverlap = Math.max(
    overlapScore(rTitle, wTitle),
    overlapScore(phonetic(rTitle), phonetic(wTitle)),
  );
  if (!titleExact && !titleContains && !startsWith && titleOverlap < 0.6) return -1;

  let score = titleExact ? 62 : titleContains || startsWith ? 46 : Math.round(titleOverlap * 42);

  let artistMatched = false;
  if (wArtist) {
    const artistExact = rArtist === wArtist || phonetic(rArtist) === phonetic(wArtist);
    const artistOverlap = overlapScore(rArtist, wArtist);
    const artistInTitle = wArtist.length >= 3 && rTitle.includes(wArtist);
    const rArtistInWanted = rArtist.length >= 3 && (wArtist.includes(rArtist) || wTitle.includes(rArtist));
    if (artistExact) {
      score += 36;
      artistMatched = true;
    } else if (artistOverlap >= 0.35 || rArtistInWanted || artistInTitle) {
      score += Math.round(28 * Math.max(artistOverlap, 0.55));
      artistMatched = true;
    }
  }
  // The uploader is often a label, while the title names the singer.
  if (!artistMatched && raw) {
    const plain = (x) => x.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
    const all = ` ${plain(raw)} `;
    // The film a song is from tells as much as its singer.
    const named = [
      ...String(item.artistName || '').split(/\s*(?:[,&/;]| feat\.? | x )\s*/i),
      String(item.albumName || '').replace(/\s*[([].*$/, ''),
      /\bfrom\s+["“']?([^"”')\]]+)/i.exec(`${item.albumName || ''} ${item.trackName || ''}`)?.[1] || '',
    ]
      .map(plain)
      .filter((name) => name.length >= 5);
    if (named.some((name) => all.includes(` ${name} `) && !` ${rTitle} `.includes(` ${name} `))) {
      score += 24;
      artistMatched = true;
    }
  }
  // Another song often has the same name, and sometimes the same length. A
  // different artist is a different song. With no artist to compare, only a
  // recording of the same length can be this one.
  const gap =
    Number(duration) > 15 && Number(item.duration) > 0
      ? Math.abs(Number(item.duration) - Number(duration))
      : null;
  if (!artistMatched) {
    if (wArtist || gap === null || gap > 4) return -1;
  }

  // Qawwalis / NFAK often exist as 12–20 min live recordings on YT vs 5–8 min cuts on LRCLIB.
  if (duration && duration > 15 && item.duration) {
    const diff = Math.abs(Number(item.duration) - Number(duration));
    if (diff <= 5) score += 20;
    else if (diff <= 15) score += 12;
    else if (diff <= 30) score += 4;
    else if (isQawwali && (titleExact || artistMatched)) score += 0;
    else if (diff > 40 && !(titleExact && artistMatched)) return -1;
    else score -= 12;
  }

  // Times are worth something only for a recording of about this length.
  if (item.syncedLyrics && (gap === null || gap <= 45)) score += 15;
  // A remix has other words around the song.
  const remix = /\bremix\b/i;
  if (remix.test(item.trackName || '') && !remix.test(`${raw} ${wantedTitle}`)) score -= 10;
  return score >= 52 ? score : -1;
}

function parseLrc(text) {
  const lines = [];
  for (const row of String(text || '').split('\n')) {
    const stamps = [...row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!stamps.length) continue;
    const words = row.replace(/\[[^\]]*\]/g, '').trim();
    const isMusic = !words || /^[♪♫🎵🎶\-\s.()[\]musicinstrumental]*$/i.test(words);
    for (const m of stamps) {
      lines.push({
        t: Number(m[1]) * 60 + Number(m[2]),
        text: isMusic ? '' : words,
        music: isMusic,
      });
    }
  }
  lines.sort((a, b) => a.t - b.t);
  return lines;
}

// Words without times. They can be read, but never shown as captions.
function parsePlain(text) {
  return String(text || '')
    .split('\n')
    .map((r) => r.replace(/\[[^\]]*\]/g, '').trim())
    .filter(Boolean)
    // "Song Name Lyrics", "Lyrics Updated By": a heading, not sung.
    .filter((line, i) => i > 2 || !/^lyrics\b|\blyrics:?$/i.test(line))
    .map((line) => ({ t: 0, text: line, plain: true, music: false }));
}
// Times fit only the recording they were made for. A live or longer version
// of the same song has other times.
const gapOf = (item, duration) =>
  Number(duration) > 15 && Number(item.duration) > 0
    ? Math.abs(Number(item.duration) - Number(duration))
    : 0;
const inSync = (item, duration) => gapOf(item, duration) <= 12;

async function getJson(url) {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
  if (!res.ok) return null;
  return res.json();
}

function pickBest(results, wantedTitle, wantedArtist, duration, opts) {
  if (!Array.isArray(results) || !results.length) return null;
  let best = null;
  let bestScore = -1;
  for (const r of results) {
    const sc = candidateScore(r, wantedTitle, wantedArtist, duration, opts);
    // Of equal ones, the recording closest in length.
    if (sc > bestScore || (sc === bestScore && sc > 0 && gapOf(r, duration) < gapOf(best, duration))) {
      bestScore = sc;
      best = r;
    }
  }
  return best;
}

class Lyrics {
  constructor({ file }) {
    this.file = file;
    this.cache = {};
    try { this.cache = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}
    this.inflight = new Map();
  }

  save() {
    const keys = Object.keys(this.cache);
    if (keys.length > 300) for (const k of keys.slice(0, keys.length - 300)) delete this.cache[k];
    try { fs.writeFileSync(this.file, JSON.stringify(this.cache)); } catch {}
  }

  async find({ title, artist, album, duration }) {
    const meta = parseYouTubeMeta(title, artist);
    const durBucket = Math.round((Number(duration) || 0) / 10) * 10;
    const key = `v16:${meta.artist || meta.people}|${meta.title}|${durBucket}`.toLowerCase();
    const hit = this.cache[key];
    if (hit && (hit.lines || Date.now() - hit.at < MISS_TTL)) return hit.lines;
    if (this.inflight.has(key)) return this.inflight.get(key);
    const p = this.lookup(meta, album, duration)
      // The connection may only have been slow. Ask once more.
      .catch(() => new Promise((go) => setTimeout(go, 3000)).then(() => this.lookup(meta, album, duration)))
      .catch(() => undefined)
      .then((lines) => {
        this.inflight.delete(key);
        if (lines === undefined) return null;
        this.cache[key] = { at: Date.now(), lines };
        this.save();
        return lines;
      });
    this.inflight.set(key, p);
    return p;
  }

  async lookup(meta, album, duration) {
    const { title: t, artist: a, isQawwali } = meta;
    const who = a || meta.people;
    if (!t) return null;
    const opts = { isQawwali, raw: meta.raw };
    const attempts = [];

    if (t && a) {
      const q = new URLSearchParams({ track_name: t, artist_name: a });
      if (album) q.set('album_name', album);
      if (duration && duration > 10) q.set('duration', String(Math.round(duration)));
      attempts.push(async () => {
        const r = await getJson(`${API}/get?${q}`);
        return r && candidateScore(r, t, a, duration, opts) >= 52 ? r : null;
      });
      attempts.push(async () =>
        pickBest(await getJson(`${API}/search?${new URLSearchParams({ track_name: t, artist_name: a })}`), t, a, duration, opts),
      );
      attempts.push(async () =>
        pickBest(await getJson(`${API}/search?${new URLSearchParams({ q: `${a} ${t}` })}`), t, a, duration, opts),
      );
    }

    if (!a && who)
      attempts.push(async () =>
        pickBest(await getJson(`${API}/search?${new URLSearchParams({ q: `${t} ${who}` })}`), t, who, duration, opts),
      );
    attempts.push(async () =>
      pickBest(await getJson(`${API}/search?${new URLSearchParams({ q: t })}`), t, who, duration, opts),
    );
    const shortTitle = t.split(/\s+/).slice(0, 3).join(' ');
    if (shortTitle && shortTitle !== t) {
      attempts.push(async () =>
        pickBest(await getJson(`${API}/search?${new URLSearchParams({ q: a ? `${a} ${shortTitle}` : shortTitle })}`), t, who, duration, opts),
      );
    }

    // Spelled differently at the end: "Akhiyan Udeek Dian", "… Diyan".
    const two = t.split(/\s+/).slice(0, 2).join(' ');
    if (a && two !== t && two !== shortTitle)
      attempts.push(async () =>
        pickBest(await getJson(`${API}/search?${new URLSearchParams({ q: `${a} ${two}` })}`), t, who, duration, opts),
      );

    // The singer is not a title. Any song with that name in it would fit.
    const isSinger = (part) =>
      !norm(part.replace(SINGERS, '')) || (!!a && ` ${norm(a)} `.includes(` ${norm(part)} `));
    const lead = a.split(/\s*[,&]\s*/)[0];
    for (const part of meta.parts || []) {
      if (part === t || isSinger(part)) continue;
      attempts.push(async () =>
        pickBest(await getJson(`${API}/search?${new URLSearchParams({ q: part })}`), t, who, duration, opts) ||
        pickBest(await getJson(`${API}/search?${new URLSearchParams({ q: part })}`), part, who, duration, opts),
      );
    }
    // "Song Actor Actor": drop words from the end until a song is found.
    const words = ((meta.parts || []).filter((part) => !isSinger(part)).at(-1) || t).split(/\s+/);
    for (let k = words.length - 1; k >= 3 && k >= words.length - 3; k--)
      attempts.push(async () =>
        pickBest(await getJson(`${API}/search?${new URLSearchParams({ q: `${words.slice(0, k).join(' ')} ${lead}` })}`), t, who, duration, opts),
      );

    let plainFallback = null;
    let plainFits = -1;
    // The right song in a video with a longer intro or ending.
    let shifted = null;
    let failed = 0;
    for (const fn of attempts) {
      // One slow answer must not end the search.
      const r = await fn().catch(() => void failed++);
      if (!r) continue;
      if (r.instrumental) {
        return [{ t: 0, text: '', music: true, instrumental: true }];
      }
      if (r.syncedLyrics && inSync(r, duration)) {
        const lines = parseLrc(r.syncedLyrics);
        if (lines.length) {
          // A video often has a few seconds more at one end. Say so, and let
          // "Singing now" line it up, instead of showing no timing at all.
          if (gapOf(r, duration) > 4) lines[0].approx = true;
          return lines;
        }
      }
      if (!shifted && r.syncedLyrics && gapOf(r, duration) <= 45) {
        const lines = parseLrc(r.syncedLyrics);
        if (lines.length) {
          lines[0].approx = true;
          shifted = lines;
        }
      }
      // The best of all answers, not the first: that can be a remix.
      const fits = candidateScore(r, t, who, duration, opts);
      if ((!plainFallback || fits > plainFits) && (r.plainLyrics || r.syncedLyrics)) {
        const lines = parsePlain(r.plainLyrics || r.syncedLyrics);
        if (lines.length) {
          plainFallback = lines;
          plainFits = fits;
        }
      }
    }
    // Not found, or not reached? Only the first may be remembered.
    if (shifted) return shifted;
    if (!plainFallback && failed) throw Error('Lyrics service did not answer');
    return plainFallback;
  }
}

module.exports = { Lyrics, parseLrc, parsePlain, clean, norm, phonetic, candidateScore, parseYouTubeMeta };
