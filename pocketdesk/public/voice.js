// Speech to text for the live screen, with a few spoken commands. Uses the phone browser's own speech recognition.
const Speech = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
export const canListen = !!Speech;
export const LANGS = [['en-IN', 'English / Hinglish'], ['hi-IN', 'हिन्दी'], ['mr-IN', 'मराठी']];

/** Phrases that press keys instead of being typed. Two words or more, so single words can still be dictated. */
export const COMMANDS = [
  [['press enter', 'send it', 'एंटर दबाओ', 'भेज दो'], { k: 'enter' }],
  [['new line', 'next line', 'नई लाइन'], { k: 'enter', m: ['shift'] }],
  [['delete that', 'scratch that', 'remove that', 'इसे हटाओ', 'हटा दो'], { erase: true }],
  [['select all', 'सब सेलेक्ट करो'], { k: 'a', m: ['ctrl'] }],
  [['copy that', 'copy it', 'कॉपी करो'], { k: 'c', m: ['ctrl'] }],
  [['paste that', 'paste it', 'पेस्ट करो'], { k: 'v', m: ['ctrl'] }],
  [['cut that', 'cut it', 'कट करो'], { k: 'x', m: ['ctrl'] }],
  [['undo that', 'undo it'], { k: 'z', m: ['ctrl'] }],
  [['redo that', 'redo it'], { k: 'y', m: ['ctrl'] }],
  [['save it', 'save file', 'सेव करो'], { k: 's', m: ['ctrl'] }],
  [['next field', 'press tab'], { k: 'tab' }],
  [['press escape', 'cancel that'], { k: 'escape' }],
  [['go back'], { k: 'left', m: ['alt'] }],
  [['new tab'], { k: 't', m: ['ctrl'] }],
  [['close tab'], { k: 'w', m: ['ctrl'] }],
  [['show desktop'], { k: 'd', m: ['win'] }],
  [['stop listening', 'stop typing', 'सुनना बंद करो', 'बंद करो'], { stop: true }],
];
/** Editing with a number in it, like "delete last three words" or "go left 2 words". */
export const EDITS = [
  ['delete last word', 'Also “delete last three words”'], ['delete line', 'Removes the line the cursor is on'], ['go left two words', 'Also right, up and down, with any number'],
  ['go to start of line', 'Also “end of line”, “start of document”'], ['select last word', 'Then say “cut that”, move, and “paste that”'], ['select line', 'Selects the whole line'],
];
const NUMBERS = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const N = `(\\d{1,2}|${Object.keys(NUMBERS).join('|')})`;
const count = (s) => Math.min(50, Math.max(1, s ? NUMBERS[s] || Number(s) : 1));
function parseEdit(plain) {
  let m;
  const is = (re) => (m = new RegExp(`^${re}$`).exec(plain));
  if (is(`(delete|remove|select) (?:the )?(?:last |previous )?(?:${N} )?words?`)) return [m[1] === 'select' ? { k: 'left', m: ['ctrl', 'shift'], n: count(m[2]) } : { k: 'backspace', m: ['ctrl'], n: count(m[2]) }];
  if (is('(delete|remove|select) (?:the |this )?line')) return [{ k: 'home' }, { k: 'end', m: ['shift'] }, ...(m[1] === 'select' ? [] : [{ k: 'delete' }])];
  if (is(`(?:go|move) (left|right)(?: ${N})?( words?)?`)) return [{ k: m[1], m: m[3] ? ['ctrl'] : [], n: count(m[2]) }];
  if (is(`(?:go|move) (up|down)(?: ${N})?(?: lines?)?`)) return [{ k: m[1], n: count(m[2]) }];
  if (is('go to (?:the )?(start|beginning|end)(?: of (?:the )?(line|document|page|file))?')) return [{ k: m[1] === 'end' ? 'end' : 'home', m: m[2] && m[2] !== 'line' ? ['ctrl'] : [] }];
  return null;
}
const ENDINGS = COMMANDS[0][0]; // "see you soon press enter" types and then presses Enter
const tidy = (s) => s.trim().replace(/[.,!?।]+$/, '').replace(/\s+/g, ' ').toLowerCase();

/** What to do with one spoken sentence: a list of { say } | { jarvis } | { k, m } | { erase } | { stop }. */
export function parseSpeech(heard) {
  const text = String(heard || '').trim().replace(/\s+/g, ' ');
  if (!text) return [];
  const jarvis = /^(?:(?:hey|hi|ok|okay|हे)\s+)?(?:jarvis|जार्विस|जारविस)[\s,]+(.+)$/i.exec(text);
  if (jarvis) return [{ jarvis: jarvis[1].trim() }];
  const plain = tidy(text);
  for (const [phrases, action] of COMMANDS) if (phrases.includes(plain)) return [action];
  const edit = parseEdit(plain);
  if (edit) return edit;
  for (const end of ENDINGS) {
    if (plain.endsWith(` ${end}`)) {
      const at = text.toLowerCase().lastIndexOf(end);
      return [{ say: text.slice(0, at).trim() }, { k: 'enter' }];
    }
  }
  return [{ say: text }];
}

/** Listens for one sentence. onDone(text, problem) is always called once. Returns { stop, abort }. */
export function listen({ lang, onInterim, onDone }) {
  const rec = new Speech();
  let heard = '';
  let problem = '';
  rec.lang = lang;
  rec.interimResults = true;
  rec.onresult = (e) => {
    heard = [...e.results].map((r) => r[0].transcript).join(' ').trim();
    onInterim?.(heard);
  };
  rec.onerror = (e) => (problem = e.error);
  rec.onend = () => onDone(heard, problem);
  rec.start();
  return { stop: () => rec.stop(), abort: () => rec.abort() };
}
/**
 * Listens until it is stopped, sentence after sentence. Sentences said within `gap` ms of each other are handed
 * over together. It waits while the phone itself is speaking. onEnd(problem) runs when it stops by itself.
 */
export function keepListening({ lang, gap = 0, quietMs = 30_000, onInterim, onText, onEnd }) {
  let on = true;
  let rec = null;
  let parts = [];
  let now = '';
  let timer = null;
  let heardAt = Date.now();
  const all = () => [...parts, now].filter(Boolean).join(' ');
  const hand = () => {
    clearTimeout(timer);
    const text = all();
    parts = [];
    now = '';
    if (text) onText(text);
  };
  const later = () => {
    clearTimeout(timer);
    if (parts.length) timer = setTimeout(hand, gap);
  };
  const end = (problem) => {
    if (!on) return;
    hand();
    on = false;
    onEnd?.(problem);
  };
  const next = () => {
    if (!on) return;
    if (globalThis.speechSynthesis?.speaking || globalThis.speechSynthesis?.pending) {
      heardAt = Date.now();
      return void setTimeout(next, 300);
    }
    const began = Date.now();
    onInterim?.(all());
    try {
      rec = listen({ lang, onInterim: (t) => {
        if (!on) return;
        heardAt = Date.now();
        clearTimeout(timer);
        now = t;
        onInterim?.(all());
      }, onDone: (text, problem) => {
        rec = null;
        if (!on) return;
        now = '';
        if (text) {
          heardAt = Date.now();
          parts.push(text);
        }
        if (gap) later();
        else hand();
        if (!on) return; // the words themselves may have stopped it
        const bad = speechProblem(problem);
        if (bad || Date.now() - heardAt > quietMs) return end(bad || null);
        // some browsers end at once when they are asked again too quickly
        setTimeout(next, Date.now() - began < 500 ? 700 : 80);
      } });
    } catch (e) {
      end(e.message);
    }
  };
  next();
  return {
    /** Ends the current sentence, so the phone does not hear itself. Listening goes on after it has spoken. */
    hush: () => rec?.stop(),
    /** keep: also hand over what was said so far. */
    stop(keep) {
      if (!on) return;
      if (keep) hand();
      on = false;
      clearTimeout(timer);
      rec?.abort();
    },
  };
}
/** Reads an answer aloud: no code, no marks, and not endlessly. In short pieces, because phones cut long ones off. */
export function speakable(text, max = 1200) {
  let s = String(text || '').replace(/```[\s\S]*?(```|$)/g, ' (code) ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, 'link')
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, ' ').replace(/[*_`#>|]+/g, ' ').replace(/[ \t]+/g, ' ').trim();
  if (s.length > max) s = `${s.slice(0, s.lastIndexOf(' ', max))}. The rest is on the screen.`;
  return (s.match(/[^.!?।\n]+[.!?।\n]*/g) || []).flatMap((x) => x.match(/.{1,220}(\s|$)|.{1,220}/gs) || []).map((x) => x.trim()).filter((x) => /[\p{L}\p{N}]/u.test(x));
}
export function speak(text) {
  for (const part of speakable(text)) {
    const u = new SpeechSynthesisUtterance(part);
    u.lang = /[\u0900-\u097f]/.test(part) ? 'hi-IN' : 'en-IN';
    speechSynthesis.speak(u);
  }
}
export const speechProblem = (p) => ({
  'not-allowed': 'Allow the microphone for this page in the browser, then try again.',
  'service-not-allowed': 'This browser does not allow speech recognition here.',
  network: 'The phone could not turn speech into words. Check its internet.',
  'audio-capture': 'No microphone was found.',
}[p] || null);
