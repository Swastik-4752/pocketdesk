// The Jarvis tab: talk to the assistant on the laptop, and use what its notch and dashboard offer.
// Imports from app.js are only used inside functions, so the two files can load in any order.
import { h, icon, fill, api, qs, ago, toast, fail, md, onLeave, shell, row, list, section, empty, iconBtn, tileBtn, menuSheet } from './app.js';
import { canListen, keepListening, parseSpeech, speak, LANGS } from './voice.js';

const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };
const view = (name, query) => api('GET', `/api/jarvis/view/${name}${query ? `?${qs(query)}` : ''}`, undefined, { auto: true });
/** One action on the laptop. Shows Jarvis's own words when it has any; returns null when it could not. */
async function act(op, value, quiet) {
  try {
    const r = await api('POST', '/api/jarvis/do', { op, value });
    if (r.said && !quiet) toast(r.said);
    return r;
  } catch (e) {
    fail(e);
    return null;
  }
}
async function post(what, body) {
  try {
    await api('POST', `/api/jarvis/${what}`, body || {});
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}
const loading = (text = 'Loading…') => h('div', { class: 'small muted pad', text });

/** Runs `work` now and every `ms` while the page is open and visible. Returns a function that runs it at once. */
function repeat(work, ms) {
  let timer = null;
  let alive = true;
  let busy = false;
  let again = false;
  const run = async () => {
    clearTimeout(timer);
    if (!alive) return;
    if (busy) return void (again = true);
    busy = true;
    if (document.visibilityState === 'visible') await work().catch(() => {});
    busy = false;
    if (!alive) return;
    if (again) {
      again = false;
      return run();
    }
    timer = setTimeout(run, typeof ms === 'function' ? ms() : ms);
  };
  const seen = () => document.visibilityState === 'visible' && run();
  document.addEventListener('visibilitychange', seen);
  onLeave(() => {
    alive = false;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', seen);
  });
  run();
  return run;
}

/** Shown on every Jarvis page while Jarvis is closed on the laptop. */
function closedCard(st, again) {
  const btn = h('button', { class: 'btn primary', disabled: st.starting, text: st.starting ? 'Opening…' : 'Open Jarvis' });
  btn.onclick = async () => {
    btn.disabled = true;
    btn.textContent = 'Opening…';
    await post('start');
    again();
  };
  return empty('mic', st.canStart ? 'Jarvis is asleep' : 'Jarvis is not open', st.canStart ? 'It opens by itself when you ask something. That takes a few seconds.' : 'Open it on the laptop, then come back here.', st.canStart ? btn : null);
}

/** A page that needs Jarvis open: loads once, or offers to open it and tries again by itself. */
function page(opts, load) {
  const box = h('div', {}, loading());
  let done = false;
  shell({ ...opts, body: box });
  const again = repeat(async () => {
    if (done) return;
    const st = await api('GET', '/api/jarvis', undefined, { auto: true });
    if (!st.running) return fill(box, closedCard(st, () => again()));
    done = true;
    try {
      await load(box);
    } catch (e) {
      done = false;
      fill(box, h('div', { class: 'card', text: e.message }));
    }
  }, () => (done ? 3_600_000 : 1500));
}

const PAGES = {
  music: viewMusic, pc: viewControls, more: viewMore, web: viewWeb, projects: viewProjects, github: viewGithub, news: viewNews,
  chats: viewChats, chat: viewOldChat, memory: viewMemory, activity: viewRuns, settings: viewSettings,
};
export function viewJarvis(name, rest) {
  if (!name) return viewTalk();
  if (Object.hasOwn(PAGES, name)) return PAGES[name](rest);
  location.hash = '#/jarvis';
}

// ---------- Chat ----------
function viewTalk() {
  let alive = true;
  let st = null;
  let drawn = '';
  let hearing = null;
  let spokenFor = null; // newest answer already known, so opening the page never reads old ones aloud
  let aloud = store('pd-jarvis-aloud') === '1' && 'speechSynthesis' in window;
  let lang = LANGS.some(([v]) => v === store('pd-jarvis-lang')) ? store('pd-jarvis-lang') : LANGS[0][0];

  const top = h('div');
  const chat = h('div', { class: 'chat', 'aria-live': 'polite' });
  const now = h('div', { class: 'stack' });
  const input = h('textarea', { rows: 1, placeholder: 'Ask Jarvis…', 'aria-label': 'Ask Jarvis', maxlength: 1500 });
  const mic = h('button', { class: 'btn round-btn mic', icon: 'mic', 'aria-label': 'Speak' });
  const go = h('button', { class: 'btn primary send-btn', icon: 'send', 'aria-label': 'Send' });
  const composer = h('div', { class: 'composer' }, h('div', { class: 'inner' }, mic, input, go));
  const toEnd = () => window.scrollTo(0, document.body.scrollHeight);
  const grow = () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  };

  const act2 = async (what, body) => {
    const ok = await post(what, body);
    poll();
    return ok;
  };
  async function say(text) {
    text = text.trim();
    if (!text) return;
    window.speechSynthesis?.cancel();
    go.disabled = true;
    if (await act2('say', { text })) {
      if (input.value.trim() === text) input.value = '';
      toEnd();
    } else if (!input.value) input.value = text; // keep the words so nothing has to be said twice
    grow();
    go.disabled = false;
  }
  go.onclick = () => say(input.value);
  input.addEventListener('input', grow);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!go.disabled) say(input.value);
    }
  });

  // The phone's own speech recognition. Once tapped it keeps listening: a short pause sends what was said.
  const Speech = canListen;
  mic.hidden = !Speech;
  function endVoice(keep) {
    const was = hearing;
    hearing = null;
    was?.stop(keep);
    mic.classList.remove('on');
    mic.setAttribute('aria-label', 'Speak');
    input.placeholder = 'Ask Jarvis…';
  }
  mic.onclick = () => {
    if (hearing) return endVoice(true);
    window.speechSynthesis?.cancel();
    mic.classList.add('on');
    mic.setAttribute('aria-label', 'Stop listening');
    input.value = '';
    input.placeholder = 'Listening… tap again to stop';
    hearing = keepListening({ lang, gap: 1600, quietMs: 60_000, onInterim: (t) => {
      input.value = t;
      grow();
    }, onText: (text) => {
      if (parseSpeech(text)[0]?.stop) {
        input.value = '';
        return endVoice();
      }
      say(text);
    }, onEnd: (problem) => {
      hearing = null;
      endVoice();
      if (alive) toast(problem || 'Stopped listening: nothing was said for a while.', !!problem);
    } });
  };
  const watchLive = () => (location.hash = '#/screen/jarvis');
  const options = () => menuSheet('Jarvis', [
    { ico: 'plus', title: 'New chat', run: () => act2('new-chat') },
    { ico: 'laptop', title: 'Live screen with Jarvis', sub: 'Watch and control the laptop while it works', run: watchLive },
    'speechSynthesis' in window ? { ico: aloud ? 'mute' : 'volume', title: aloud ? 'Stop reading answers aloud' : 'Read answers aloud on this phone', run: () => {
      aloud = !aloud;
      store('pd-jarvis-aloud', aloud ? '1' : '0');
      if (!aloud) speechSynthesis.cancel();
      toast(aloud ? 'Answers are read aloud' : 'Answers are silent');
    } } : null,
    Speech ? { ico: 'chat', title: 'Language I speak', sub: LANGS.find(([v]) => v === lang)[1], run: () => menuSheet('Language I speak', LANGS.map(([v, t]) => ({ ico: v === lang ? 'check' : 'chat', title: t, run: () => {
      lang = v;
      store('pd-jarvis-lang', v);
    } }))) } : null,
    st?.listening
      ? { ico: 'stop', title: 'Stop the laptop’s microphone', run: () => act2('stop') }
      : { ico: 'mic', title: 'Use the laptop’s microphone', sub: 'Starts a voice session there. It shares the mic and screen with your AI.', run: () => act('listen').then(poll) },
  ]);

  function redraw() {
    composer.hidden = !st.running && !st.canStart; // asleep: asking opens it
    more.hidden = !st.running;
    if (!st.running) {
      fill(top, closedCard(st, () => poll()));
      fill(chat);
      return fill(now);
    }
    fill(top,
      st.locked ? h('div', { class: 'card warn-card small', text: 'Windows is locked. Jarvis can answer and play music, but it cannot click or type until you unlock the laptop.' }) : null,
      st.listening ? h('div', { class: 'card row' }, h('span', { class: 'grow', text: st.muted ? 'The laptop’s microphone is muted' : 'The laptop is listening' }),
        h('button', { class: 'btn small', text: st.muted ? 'Unmute' : 'Mute', onclick: () => act('mute').then(poll) }),
        h('button', { class: 'btn small danger', text: 'Stop', onclick: () => act2('stop') })) : null);
    fill(chat, st.messages.length ? st.messages.map((m) => (m.role === 'user' ? h('div', { class: 'msg user', text: m.text }) : md(m.text)))
      : h('div', { class: 'hello' }, h('strong', { text: 'What can I do for you?' }),
        ['Play lo-fi music on YouTube', 'What is on my screen?', 'Open WhatsApp'].map((t) => h('button', { class: 'chip-link', text: t, onclick: () => say(t) }))));
    const q = st.question;
    const working = st.busy || st.mode === 'working';
    fill(now,
      working ? h('div', { class: 'card stack' },
        h('div', { class: 'row' }, h('span', { class: 'spinner' }), h('div', { class: 'grow', text: st.status || 'Working…' }), h('button', { class: 'btn small danger', text: 'Stop', onclick: () => act2('stop') })),
        st.run?.status === 'working' && st.run.steps.length ? h('ol', { class: 'steps' }, st.run.steps.map((s) => h('li', { text: s }))) : null) : null,
      q ? h('div', { class: 'perm stack' }, h('strong', { text: q.text }), q.detail ? h('div', { class: 'small muted', text: q.detail }) : null,
        h('div', { class: 'row' },
          h('button', { class: 'btn grow', text: 'Cancel', onclick: () => act2('answer', { id: q.id, yes: false, text: q.text }) }),
          h('button', { class: 'btn primary grow', text: q.yes, onclick: () => act2('answer', { id: q.id, yes: true, text: q.text }) }))) : null,
      !q && st.waiting ? h('div', { class: 'card small', text: 'Jarvis is waiting for an answer on the laptop.' }) : null,
      !working && st.notice ? h('div', { class: 'card warn-card stack' }, h('strong', { text: st.notice.title }), h('div', { class: 'small', text: st.notice.text }),
        st.notice.again ? h('button', { class: 'btn small', text: st.notice.again, onclick: () => act2('carry-on') }) : null) : null);
  }

  const more = iconBtn('more', 'More', options);
  more.hidden = true;
  const actions = h('div', { class: 'row' }, iconBtn('laptop', 'Live screen with Jarvis', watchLive), more);
  shell({ title: 'Jarvis', seg: '#/jarvis', actions, body: [top, chat, now], composer });
  composer.hidden = true;
  fill(top, loading('Connecting to Jarvis…'));
  const poll = repeat(async () => {
    let next;
    try {
      next = await api('GET', '/api/jarvis', undefined, { auto: true });
    } catch (e) {
      if (!st) fill(top, h('div', { class: 'card small', text: e.message }));
      return;
    }
    if (!alive) return;
    st = next;
    const last = next.messages?.at(-1);
    const answer = last?.role === 'assistant' ? last : null;
    if (spokenFor === null) spokenFor = answer?.id || '';
    else if (answer && answer.id !== spokenFor) {
      spokenFor = answer.id;
      if (aloud) {
        speak(answer.text);
        hearing?.hush(); // the microphone waits until this is finished
      }
    }
    const sig = JSON.stringify(next);
    if (sig === drawn) return;
    // follow the talk, unless the person scrolled up to read
    const atEnd = !drawn || window.innerHeight + window.scrollY > document.body.scrollHeight - 120;
    drawn = sig;
    redraw();
    if (atEnd) toEnd();
  }, () => (!st?.running || st.busy || st.mode === 'working' || st.question ? 1000 : 2500));
  onLeave(() => {
    alive = false;
    endVoice();
    window.speechSynthesis?.cancel();
  });
}

// ---------- Music ----------
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function viewMusic() {
  const box = h('div', {}, loading());
  shell({ title: 'Jarvis', seg: '#/jarvis/music', body: box });
  let s = null;
  let lyrics = null;
  let rev = '';
  let artRev = 0;
  let readAt = 0;
  let nowLine = -1;
  let sig = '';
  let seekEl = null;
  let timeEl = null;
  const art = h('img', { class: 'cover', alt: '', hidden: true });
  const words = h('div', { class: 'lyrics' });
  for (const kind of ['touchstart', 'wheel', 'pointerdown']) words.addEventListener(kind, () => (readAt = Date.now()), { passive: true });
  const at = () => Math.min(s.media.duration || Infinity, s.media.position + (s.media.playing ? ((Date.now() - s.got) / 1000) * s.media.rate : 0));
  const timed = () => lyrics?.length && !lyrics[0].plain && !lyrics[0].instrumental;
  const doIt = async (op, value) => {
    await act(op, value, true);
    poll();
  };

  function drawWords() {
    nowLine = -1;
    fill(words, lyrics?.length
      ? lyrics[0].instrumental ? h('p', { text: 'Instrumental: no words in this one' })
        : lyrics.map((l) => h(timed() ? 'button' : 'p', { type: timed() ? 'button' : null, text: l.text || '♪', onclick: timed() ? () => {
          readAt = 0;
          doIt('media-seek', Math.max(0, l.t - s.offset));
        } : null }))
      : h('p', { class: 'speech', text: s.speech || (s.busy ? 'Looking for the lyrics…' : s.captions ? 'No lyrics found. Captions show here while people speak or sing.' : 'No lyrics found for this.') }));
  }
  function follow() {
    if (!s?.media) return;
    const pos = at();
    if (timeEl) timeEl.textContent = clock(pos);
    if (seekEl && document.activeElement !== seekEl) seekEl.value = String(Math.floor(pos));
    let line = -1;
    if (timed()) for (let i = 0; i < lyrics.length && lyrics[i].t <= pos + s.offset; i++) line = i;
    else if (lyrics?.length) line = s.line;
    if (line === nowLine || !lyrics?.length) return;
    words.children[nowLine]?.classList.remove('on');
    nowLine = line;
    const el = words.children[line];
    if (!el) return;
    el.classList.add('on');
    if (Date.now() - readAt > 5000) words.scrollTo({ top: el.offsetTop - words.clientHeight / 2 + el.clientHeight / 2, behavior: 'smooth' });
  }
  function draw() {
    const m = s.media;
    if (!m) {
      seekEl = timeEl = null;
      return fill(box, empty('music', 'Nothing is playing', s.status || 'Play a song or video on the laptop, or ask for one.',
        h('a', { class: 'btn primary', href: '#/jarvis', text: 'Ask Jarvis' })));
    }
    timeEl = h('span', { text: clock(at()) });
    seekEl = h('input', { type: 'range', min: 0, max: Math.max(1, Math.floor(m.duration)), value: Math.floor(at()), 'aria-label': 'Position in the song', disabled: !m.duration,
      oninput: (e) => (timeEl.textContent = clock(Number(e.target.value))),
      onchange: (e) => { e.target.blur(); readAt = 0; doIt('media-seek', Number(e.target.value)); } });
    const off = s.offset;
    fill(box,
      h('div', { class: 'player' }, art,
        h('div', { class: 'song' }, h('strong', { class: 'ellipsis', text: m.title }), h('span', { class: 'small muted ellipsis', text: m.artist })),
        h('div', { class: 'seek' }, timeEl, seekEl, h('span', { text: clock(m.duration) })),
        h('div', { class: 'media' },
          iconBtn('volumelow', 'Volume down', () => post('do', { op: 'system', value: 'volume_down' })),
          iconBtn('prev', 'Previous', () => doIt('media-prev')),
          iconBtn(m.playing ? 'pause' : 'play', m.playing ? 'Pause' : 'Play', () => doIt('media-toggle'), 'main'),
          iconBtn('next', 'Next', () => doIt('media-next')),
          iconBtn('volume', 'Volume up', () => post('do', { op: 'system', value: 'volume_up' })))),
      words,
      h('div', { class: 'chips center' },
        timed() ? [
          h('button', { class: 'chip-link', text: 'Lyrics later', onclick: () => doIt('lyrics-offset', -0.5) }),
          h('button', { class: 'chip-link', text: off ? `${off > 0 ? '+' : ''}${off.toFixed(1)} s · reset` : 'In sync', onclick: () => doIt('lyrics-offset', 0) }),
          h('button', { class: 'chip-link', text: 'Lyrics sooner', onclick: () => doIt('lyrics-offset', 0.5) }),
          h('button', { class: 'chip-link', text: 'Singing starts now', onclick: () => doIt('sync-vocal') })] : null,
        h('button', { class: `chip-link${s.captions ? ' on' : ''}`, 'aria-pressed': String(s.captions), text: `Captions ${s.captions ? 'on' : 'off'}`, onclick: () => doIt('toggle-subtitles') }),
        s.captions ? h('button', { class: `chip-link${s.google ? ' on' : ''}`, 'aria-pressed': String(s.google), text: `Google captions ${s.google ? 'on' : 'off'}`, onclick: () => (s.google || confirm('Send the laptop’s sound to Google when a video has no captions of its own?')) && doIt('toggle-google-captions') }) : null));
    drawWords();
    follow();
  }
  const poll = repeat(async () => {
    let next;
    try {
      next = await view('music', { lyrics: rev });
    } catch (e) {
      sig = '';
      s = null;
      const st = await api('GET', '/api/jarvis', undefined, { auto: true }).catch(() => null);
      return fill(box, st && !st.running ? closedCard(st, () => poll()) : h('div', { class: 'card', text: e.message }));
    }
    const fresh = String(next.lyricsRev) !== rev;
    if (fresh) {
      lyrics = next.lyrics || null;
      rev = String(next.lyricsRev);
      readAt = 0;
    }
    s = { ...next, got: Date.now() };
    const m = next.media;
    const nextSig = JSON.stringify([m?.title, m?.artist, m?.playing, m?.duration, rev, next.offset, next.captions, next.google, next.busy, next.status, lyrics?.length ? '' : next.speech]);
    if (nextSig !== sig && document.activeElement !== seekEl) {
      sig = nextSig;
      draw();
    }
    follow();
    if (next.art !== artRev) {
      artRev = next.art;
      const src = next.art ? (await view('art').catch(() => ({}))).art : '';
      art.hidden = !src;
      if (src) art.src = src;
    }
  }, () => (s?.media ? 1500 : 3000));
  const tick = setInterval(follow, 300);
  onLeave(() => clearInterval(tick));
}

// ---------- Controls ----------
function viewControls() {
  page({ title: 'Jarvis', seg: '#/jarvis/pc' }, async (box) => {
    let pc = null;
    const load = async () => {
      ({ pc } = await view('pc'));
      if (!pc) throw new Error('Windows did not answer. Try again in a moment.');
      draw();
    };
    const run = async (value) => {
      if (await act('system', value)) await load().catch(fail);
      else draw();
    };
    const ask = (text) => post('say', { text }).then((ok) => ok && toast('Sent to Jarvis'));
    const level = (name, ico, label, min) => {
      if (pc[name] == null) return null;
      const out = h('output', { text: `${pc[name]}%` });
      return h('label', { class: 'level' }, icon(ico), h('input', { type: 'range', min, max: 100, value: pc[name], 'aria-label': label,
        oninput: (e) => (out.textContent = `${e.target.value}%`), onchange: (e) => run(`${name} ${e.target.value}`) }), out);
    };
    const flip = (on, ico, label, off, back) => (on == null ? null : tileBtn({ ico, label, on, onclick: (e) => {
      e.currentTarget.disabled = true;
      run(on ? off : back);
    } }));
    const not = (v) => (v == null ? null : !v);
    const sure = (value, text) => row({ ico: value === 'sign_out' ? 'back' : value === 'empty_recycle_bin' ? 'trash' : value === 'close_all_windows' ? 'close' : 'power', title: text, end: null, onclick: async () => {
      // Jarvis asks "are you sure" itself; the question shows on the Chat page and on the laptop
      if (await act('system', value)) location.hash = '#/jarvis';
    } });
    function draw() {
      fill(box,
        h('div', { class: 'card levels' }, level('volume', 'volume', 'Volume', 0), level('brightness', 'sun', 'Brightness', 5)),
        h('div', { class: 'quick-grid' },
          pc.wifi == null ? null : tileBtn({ ico: 'wifi', label: 'Wi-Fi', on: pc.wifi, onclick: () => {
            if (pc.wifi && !confirm('Turn off Wi-Fi on the laptop?\n\nIf Wi-Fi is its only internet, this phone loses the laptop until someone turns it on there.')) return;
            run(pc.wifi ? 'wifi_off' : 'wifi_on');
          } }),
          flip(pc.bluetooth, 'bluetooth', 'Bluetooth', 'bluetooth_off', 'bluetooth_on'),
          flip(not(pc.muted), 'volume', 'Sound', 'mute', 'unmute'),
          flip(not(pc.micMuted), 'mic', 'Mic', 'mic_mute', 'mic_unmute'),
          flip(pc.dark, 'moon', 'Dark', 'light_mode', 'dark_mode'),
          tileBtn({ ico: 'camera', label: 'Screenshot', onclick: () => ask('save screenshot') }),
          tileBtn({ ico: 'window', label: 'Desktop', onclick: () => run('show_desktop') }),
          tileBtn({ ico: 'lock', label: 'Lock', onclick: () => run('lock') })),
        h('div', { class: 'small muted foot', text: [pc.battery != null && `Battery ${pc.battery}%`, pc.memory != null && `Memory ${pc.memory}%`, pc.cpu != null && `Processor ${pc.cpu}%`, pc.diskFree != null && `${pc.diskFree} GB free`].filter(Boolean).join(' · ') }),
        section('Jarvis on the laptop screen'),
        list(
          row({ ico: 'window', title: 'Show the notch', end: null, onclick: () => act('show-notch').then((r) => r && toast('The notch is on')) }),
          row({ ico: 'close', title: 'Hide the notch', end: null, onclick: () => act('hide-notch').then((r) => r && toast('The notch is hidden')) }),
          row({ ico: 'laptop', title: 'Open the Jarvis window', end: null, onclick: () => act('show-app').then((r) => r && toast('Opened on the laptop')) })),
        section('Asks first'),
        list(sure('close_all_windows', 'Close every window'), sure('empty_recycle_bin', 'Empty the Recycle Bin'), sure('sign_out', 'Sign out of Windows'), sure('restart', 'Restart'), sure('shutdown', 'Shut down')));
    }
    await load();
  });
}

// ---------- More ----------
function viewMore() {
  shell({ title: 'Jarvis', seg: '#/jarvis/more', body: [
    list(
      row({ ico: 'globe', title: 'Web, YouTube and email', sub: 'Open on the laptop, or write a draft', href: '#/jarvis/web' }),
      row({ ico: 'code', title: 'Recent projects', sub: 'Open in the laptop’s editor', href: '#/jarvis/projects' }),
      row({ ico: 'branch', title: 'GitHub', sub: 'Repositories and pull requests', href: '#/jarvis/github' }),
      row({ ico: 'news', title: 'News', sub: 'AI, India, world', href: '#/jarvis/news' })),
    section('History'),
    list(
      row({ ico: 'chat', title: 'Past chats', href: '#/jarvis/chats' }),
      row({ ico: 'brain', title: 'Memory', sub: 'What Jarvis knows about you', href: '#/jarvis/memory' }),
      row({ ico: 'clock', title: 'Activity', sub: 'Each request and its steps', href: '#/jarvis/activity' })),
    section('Jarvis'),
    list(row({ ico: 'sliders', title: 'Settings', sub: 'Voice, control, AI', href: '#/jarvis/settings' }))] });
}
const sub = (title) => ({ title, back: '#/jarvis/more' });

function viewWeb() {
  page(sub('Web and email'), async (box) => {
    const web = h('input', { type: 'text', placeholder: 'Search or web address', 'aria-label': 'Search or web address', maxlength: 1500, autocapitalize: 'off', enterkeyhint: 'go' });
    const open = () => web.value.trim() ? act('open-web', web.value.trim()) : web.focus();
    web.addEventListener('keydown', (e) => e.key === 'Enter' && open());
    const [to, subject] = [['email', 'To', 320], ['text', 'Subject', 300]].map(([type, placeholder, maxlength]) => h('input', { type, placeholder, 'aria-label': placeholder, maxlength, autocomplete: 'off' }));
    const body = h('textarea', { rows: 5, placeholder: 'Message', 'aria-label': 'Message', maxlength: 4000 });
    const link = (title, url) => h('button', { class: 'chip-link', text: title, onclick: () => act('open-web', url) });
    fill(box,
      h('div', { class: 'card stack' }, web,
        h('div', { class: 'row' }, h('button', { class: 'btn primary grow', text: 'Open on laptop', onclick: open }), h('button', { class: 'btn grow', text: 'YouTube', onclick: () => act('youtube', web.value) })),
        h('div', { class: 'chips' }, link('Gmail', 'https://mail.google.com/'), link('Drive', 'https://drive.google.com/'), link('Calendar', 'https://calendar.google.com/'),
          link('Subscriptions', 'https://www.youtube.com/feed/subscriptions'), link('Watch history', 'https://www.youtube.com/feed/history'))),
      section('Email draft'),
      h('div', { class: 'card stack' }, to, subject, body,
        h('button', { class: 'btn primary block', text: 'Draft in Gmail on the laptop', onclick: () => act('compose', { to: to.value.trim(), subject: subject.value, body: body.value }) }),
        h('div', { class: 'small muted', text: 'Nothing is sent. You press Send in Gmail.' })));
  });
}

function viewProjects() {
  page(sub('Recent projects'), async (box) => {
    const { projects } = await view('projects', { fresh: 1 });
    fill(box, projects.length ? list(...projects.map((p) => row({ ico: p.git ? 'branch' : 'folder', title: p.name, sub: `${ago(p.at)} · ${p.dir}`, end: null, onclick: () => act('open-project', p.dir) })))
      : empty('code', 'No projects found'));
  });
}

function viewGithub() {
  page(sub('GitHub'), async (box) => {
    fill(box, loading('Asking GitHub…'));
    const g = await view('github');
    if (g.error) return fill(box, empty('branch', 'GitHub is not connected', g.error));
    const part = (title, items, ico) => (items?.length ? [section(title), list(...items.map((x) => row({ ico, title: x.name, sub: [x.repo, x.private ? 'private' : null, ago(Date.parse(x.at))].filter(Boolean).join(' · '), href: x.url })))] : null);
    fill(box, part('Open pull requests', g.prs, 'branch'), part('Notifications', g.notes, 'bell'), part('Repositories', g.repos, 'code'));
  });
}

function viewNews() {
  page(sub('News'), async (box) => {
    const cats = [['ai', 'AI'], ['xai', 'X / Buzz'], ['india', 'India'], ['world', 'World']];
    let cat = store('pd-news') || 'ai';
    let turn = 0;
    const pills = h('div', { class: 'chips' });
    const items = h('div');
    async function load() {
      const mine = ++turn;
      fill(pills, cats.map(([id, name]) => h('button', { class: `chip-link${id === cat ? ' on' : ''}`, 'aria-pressed': String(id === cat), text: name, onclick: () => {
        cat = id;
        store('pd-news', id);
        load();
      } })));
      fill(items, loading('Loading the news…'));
      const r = await view('news', { category: cat }).catch(() => ({ items: [] }));
      if (mine !== turn) return;
      fill(items, r.items.length ? list(...r.items.filter((n) => /^https?:/.test(n.url)).map((n) => row({ title: n.title, sub: `${n.source || 'Web'} · ${ago(Number(n.at) || Date.parse(n.at))}`, href: n.url })))
        : empty('news', 'Could not load the news', 'Check the laptop’s internet and try again.', h('button', { class: 'btn', text: 'Try again', onclick: load })));
    }
    fill(box, pills, items);
    await load();
  });
}

const bubbles = (messages) => messages.map((m) => (m.role === 'user' ? h('div', { class: 'msg user', text: m.text }) : md(m.text)));
function viewChats() {
  page(sub('Past chats'), async (box) => {
    const find = h('input', { type: 'search', placeholder: 'Search chats', 'aria-label': 'Search chats' });
    const items = h('div');
    let turn = 0;
    async function load() {
      const mine = ++turn;
      const { chats } = await view('chats', { q: find.value.trim() });
      if (mine !== turn) return;
      fill(items, chats.length ? list(...chats.map((c) => row({ ico: 'chat', title: c.title, sub: `${ago(c.at)} · ${c.count} message${c.count === 1 ? '' : 's'}${c.current ? ' · open now' : ''}`, href: `#/jarvis/chat/${encodeURIComponent(c.id)}` })))
        : empty('chat', find.value ? 'Nothing found' : 'No chats yet'),
      chats.length && !find.value ? h('button', { class: 'btn danger block quiet', text: 'Delete all chats', onclick: async () => {
        if (confirm('Delete every Jarvis chat?\n\nThis cannot be undone.') && (await act('clear-chats'))) load();
      } }) : null);
    }
    let wait;
    find.oninput = () => {
      clearTimeout(wait);
      wait = setTimeout(() => load().catch(fail), 250);
    };
    fill(box, find, items);
    await load();
  });
}
function viewOldChat(id) {
  page({ title: 'Chat', back: '#/jarvis/chats' }, async (box) => {
    const { messages } = await view('chat', { id });
    fill(box, messages.length ? [
      h('div', { class: 'chat' }, bubbles(messages)),
      h('div', { class: 'row foot-actions' },
        h('button', { class: 'btn danger', icon: 'trash', text: 'Delete', onclick: async () => {
          if (confirm('Delete this chat?\n\nThis cannot be undone.') && (await act('delete-chat', id))) location.hash = '#/jarvis/chats';
        } }),
        h('button', { class: 'btn primary grow', text: 'Carry on with this chat', onclick: async () => {
          if (await act('open-chat', id)) location.hash = '#/jarvis';
        } }))] : empty('chat', 'This chat is gone'));
  });
}

function viewMemory() {
  page(sub('Memory'), async (box) => {
    const add = h('input', { type: 'text', placeholder: 'Something to remember', 'aria-label': 'New memory', maxlength: 400 });
    const items = h('div');
    const save = async () => {
      if (!add.value.trim()) return add.focus();
      if (await act('add-memory', add.value.trim())) {
        add.value = '';
        load();
      }
    };
    add.addEventListener('keydown', (e) => e.key === 'Enter' && save());
    async function load() {
      const { memory } = await view('memory');
      fill(items, memory.length ? list(...memory.map((m) => row({ title: m.text, sub: ago(m.at), end: icon('more', 'chev'), onclick: () => menuSheet(m.text, [
        { ico: 'edit', title: 'Change it', run: async () => {
          const text = prompt('Change this memory', m.text)?.trim();
          if (text && text !== m.text && (await act('edit-memory', { id: m.id, text: text.slice(0, 400) }))) load();
        } },
        { ico: 'trash', title: 'Forget it', run: async () => {
          if (confirm(`Forget this?\n\n${m.text}`) && (await act('delete-memory', m.id))) load();
        } }]) })))
        : empty('brain', 'Nothing saved yet', 'Tell Jarvis “remember that…”, or write it above.'),
      memory.length ? h('button', { class: 'btn danger block quiet', text: 'Forget everything', onclick: async () => {
        if (confirm('Forget everything Jarvis knows about you?\n\nThis cannot be undone.') && (await act('clear-memory'))) load();
      } }) : null);
    }
    fill(box, h('div', { class: 'row field-row' }, add, h('button', { class: 'btn primary', text: 'Save', onclick: save })), items);
    box.classList.add('wrap-titles');
    await load();
  });
}

function viewRuns() {
  page(sub('Activity'), async (box) => {
    let show = 'all';
    const { activity } = await view('activity');
    const words = { done: 'Done', working: 'Working', stopped: 'Stopped', problem: 'Problem' };
    const tone = { done: 'idle', working: 'working', stopped: 'closed', problem: 'error' };
    function draw() {
      const shown = activity.filter((a) => show === 'all' || a.status === show);
      fill(box,
        h('div', { class: 'chips' }, [['all', 'All'], ['done', 'Done'], ['problem', 'Problems']].map(([id, name]) => h('button', { class: `chip-link${show === id ? ' on' : ''}`, 'aria-pressed': String(show === id), text: name, onclick: () => { show = id; draw(); } }))),
        shown.length ? h('div', { class: 'list' }, shown.map((a) => h('details', { class: 'item run' },
          h('summary', {}, h('span', { class: 'grow' }, h('span', { class: 'row-title ellipsis', text: a.ask || 'Voice request' }), h('span', { class: 'row-sub', text: ago(a.at) })), h('span', { class: `chip ${tone[a.status] || ''}`, text: words[a.status] || a.status })),
          a.steps.length ? h('ol', { class: 'steps' }, a.steps.map((s) => h('li', { text: s }))) : null,
          a.note ? h('p', { class: 'small', text: a.note }) : null))) : empty('clock', 'Nothing here'),
        activity.length ? h('button', { class: 'btn danger block quiet', text: 'Clear activity', onclick: async () => {
          if (confirm('Clear the whole activity list?\n\nThis cannot be undone.') && (await act('clear-activity'))) {
            activity.length = 0;
            draw();
          }
        } }) : null);
    }
    draw();
  });
}

// ---------- Settings ----------
function viewSettings() {
  page(sub('Settings'), async (box) => {
    let s;
    const load = async () => {
      s = await view('settings');
      draw();
    };
    const set = async (op, value) => {
      const ok = await act(op, value);
      await load().catch(fail);
      return ok;
    };
    const tick = (op, on, title, note, ask) => h('label', { class: 'item' }, h('span', { class: 'grow' }, h('span', { class: 'row-title', text: title }), note ? h('span', { class: 'row-sub', text: note }) : null),
      h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: on, onchange: (e) => {
        if (ask && e.target.checked && !confirm(ask)) return void (e.target.checked = false);
        set(op, e.target.checked);
      } }));
    const pick = (title, note, value, options, change) => h('label', { class: 'item pick' }, h('span', { class: 'grow' }, h('span', { class: 'row-title', text: title }), note ? h('span', { class: 'row-sub', text: note }) : null),
      h('select', { class: 'inline-select', onchange: (e) => change(e.target.value) }, options.map(([v, t]) => h('option', { value: v, text: t, selected: v === value }))));

    function draw() {
      const ready = s.providers.filter((p) => p.configured);
      const order = [0, 1, 2].map((i) => s.combo[i] || '');
      const choose = (i, v) => {
        const next = [...order];
        next[i] = v;
        const clean = [...new Set(next.filter(Boolean))];
        if (i === 0 && !confirm('Change the main AI?\n\nThis stops the current task and switches off sharing button names and window titles, until you turn them on again for the new AI.')) return draw();
        set('combo', clean);
      };
      fill(box,
        section('Voice'),
        list(
          pick('On/off key', 'On the laptop’s keyboard', s.jarvisKey, [['off', 'No key'], ['Ctrl twice', 'Ctrl twice'], ...Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, `F${i + 1}`])], (v) => set('jarvisKey', v)),
          tick('liveReplies', s.liveReplies, 'Speak in voice sessions'),
          tick('speak', s.speak, 'Speak answers to typed requests', 'On the laptop’s speakers'),
          tick('sound', s.sound, 'Chime when it starts or stops listening'),
          row({ ico: 'volume', title: s.jarvisVoice ? 'Test the Jarvis voice' : 'Open VoiceStudio', sub: s.voiceStatus || null, end: null, onclick: () => act(s.jarvisVoice ? 'test-voice' : 'open-voice').then((r) => r && !s.jarvisVoice && toast('Opening on the laptop')) })),
        section('Control'),
        list(
          tick('routine', s.review === 'never', 'Hands-free', 'Never asks before clicks and typing', 'Let Jarvis click, type and send without asking?\n\nShutting down and closing everything still ask.'),
          tick('shareControls', s.shareControls, 'Precise clicks', 'Shares button names with your AI. They can contain private text.'),
          tick('shareDesktop', s.shareDesktop, 'Share window titles', 'Shares open window titles with your AI'),
          s.spaceSupported ? tick('spaceShortcuts', s.spaceShortcuts, 'Double Space', 'Two taps on Space start or stop Jarvis') : null,
          row({ ico: 'file', title: s.taskFile || 'No file for the next task', sub: s.taskFile ? 'Ready for the next task. Tap to clear.' : 'Pick one in Files → ••• → Give it to Jarvis', end: null, onclick: () => (s.taskFile ? set('forget-file') : (location.hash = '#/files')) })),
        section('AI'),
        list(
          ...['Main AI', 'Backup 1', 'Backup 2'].map((title, i) => pick(title, i ? null : s.model || null, order[i], [...(i ? [['', 'None']] : []), ...ready.map((p) => [p.id, ready.some((q) => q !== p && q.name === p.name) ? `${p.name} · ${p.model}` : p.name])], (v) => choose(i, v))),
          row({ ico: 'sliders', title: 'Keys, models and approvals', sub: 'Opens on the laptop. Keys are only typed there.', end: null, onclick: () => act('more-settings').then((r) => r && toast('Opened on the laptop')) })),
        section('Sleep'),
        list(
          s.sleepAfter === undefined ? null : pick('Sleep when not used', 'Frees the laptop’s memory. Asking something opens it again.', String(s.sleepAfter), [['0', 'Never'], ['5', '5 min'], ['10', '10 min'], ['30', '30 min'], ['60', '1 hour']], (v) => set('sleepAfter', Number(v))),
          row({ ico: 'moon', title: 'Sleep now', sub: s.jarvisKey === 'off' ? 'Asking something from here opens it again' : `${s.jarvisKey} on the laptop, or asking from here, opens it again`, end: null, onclick: async () => {
            if (await act('quit')) {
              toast('Jarvis is going to sleep');
              setTimeout(() => (location.hash = '#/jarvis'), 1500);
            }
          } })),
        section('App'),
        list(
          pick('Look of the laptop window', null, s.theme, [['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], (v) => set('theme', v))),
        h('div', { class: 'small muted foot', text: `Jarvis ${s.version || ''}` }));
    }
    await load();
  });
}
