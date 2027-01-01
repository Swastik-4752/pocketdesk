// Jarvis under the live screen: ask it something and watch it work.
import { h, fill, api, fail, md, iconBtn } from './app.js';

export function jarvisPanel({ onListen, onClose, onSize, onMarkDone }) {
  let place = ''; // where the person pointed, sent along with the next question
  let open = false;
  let alive = true;
  let timer = null;
  let busy = false;
  let drawn = '';
  let known = null; // newest answer already seen
  const body = h('div', { class: 'live-jarvis-body', 'aria-live': 'polite' });
  const input = h('input', { type: 'text', placeholder: 'Ask Jarvis…', 'aria-label': 'Ask Jarvis', maxlength: 1500, enterkeyhint: 'send' });
  const mic = iconBtn('mic', 'Speak to Jarvis', () => onListen());
  const chips = h('div', { class: 'live-chips' }, ['What is this?', 'Click this', 'Explain this error', 'Read this to me', 'Translate this to Hindi'].map((t) => h('button', { class: 'live-key', type: 'button', text: t, onclick: () => ask(t) })));
  chips.hidden = true;
  const el = h('section', { class: 'live-jarvis', 'aria-label': 'Jarvis' }, body, chips,
    h('form', { class: 'live-jarvis-ask', onsubmit: (e) => { e.preventDefault(); ask(input.value); } },
      onListen ? mic : null, input, h('button', { class: 'icon-btn', type: 'submit', icon: 'send', 'aria-label': 'Send' }), iconBtn('close', 'Close Jarvis', () => onClose())));
  el.hidden = true;

  const post = async (what, data) => {
    try {
      await api('POST', `/api/jarvis/${what}`, data || {});
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      poll();
    }
  };
  async function ask(text) {
    text = String(text || '').trim();
    if (!text) return;
    window.speechSynthesis?.cancel();
    const full = place ? `${place} ${text}` : text;
    if (await post('say', { text: full.slice(0, 1500) })) {
      if (input.value.trim() === text) input.value = '';
      place = '';
      chips.hidden = true;
    } else input.value = text;
  }
  function draw(st) {
    if (!st.running) {
      const starting = st.starting;
      return fill(body, h('div', { class: 'row' }, h('span', { class: 'grow', text: starting ? 'Jarvis is opening…' : st.canStart ? 'Jarvis is asleep. Ask something and it opens by itself.' : 'Jarvis is not open on the laptop.' }),
        st.canStart && !starting ? h('button', { class: 'btn small primary', type: 'button', text: 'Open Jarvis', onclick: () => post('start') }) : null));
    }
    const q = st.question;
    const working = st.busy || st.mode === 'working';
    const last = st.messages.slice(-2);
    fill(body,
      last.map((m) => (m.role === 'user' ? h('div', { class: 'live-you', text: m.text }) : md(m.text))),
      !last.length && !working ? h('div', { class: 'muted', text: 'Ask Jarvis to do something and watch it happen above.' }) : null,
      working ? h('div', { class: 'row' }, h('span', { class: 'spinner' }), h('span', { class: 'grow', text: st.run?.status === 'working' && st.run.steps.length ? st.run.steps.at(-1) : st.status || 'Working…' }),
        h('button', { class: 'btn small danger', type: 'button', text: 'Stop', onclick: () => post('stop') })) : null,
      q ? h('div', { class: 'stack' }, h('strong', { text: q.text }), q.detail ? h('div', { class: 'small', text: q.detail }) : null,
        h('div', { class: 'row' }, h('button', { class: 'btn grow', type: 'button', text: 'Cancel', onclick: () => post('answer', { id: q.id, yes: false, text: q.text }) }),
          h('button', { class: 'btn primary grow', type: 'button', text: q.yes, onclick: () => post('answer', { id: q.id, yes: true, text: q.text }) }))) : null,
      !q && st.waiting ? h('div', { text: 'Jarvis is waiting for an answer on the laptop.' }) : null,
      !working && st.notice ? h('div', { text: `${st.notice.title}. ${st.notice.text}` }) : null);
    body.scrollTop = body.scrollHeight;
  }
  function speak(text) {
    let aloud = false;
    try { aloud = localStorage.getItem('pd-jarvis-aloud') === '1'; } catch { /* private mode */ }
    if (!aloud || !('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text.slice(0, 600));
    u.lang = /[\u0900-\u097f]/.test(text) ? 'hi-IN' : 'en-IN';
    speechSynthesis.speak(u);
  }
  async function poll() {
    clearTimeout(timer);
    if (!alive || !open || busy) return;
    busy = true;
    let wait = 2500;
    try {
      if (document.visibilityState === 'visible') {
        const st = await api('GET', '/api/jarvis', undefined, { auto: true });
        if (st.starting || st.busy || st.mode === 'working' || st.question) wait = 800;
        const last = st.messages?.at(-1);
        const answer = last?.role === 'assistant' ? last : null;
        if (known === null) known = answer?.id || '';
        else if (answer && answer.id !== known) {
          known = answer.id;
          speak(answer.text);
        }
        const sig = JSON.stringify([st.running, st.starting, st.busy, st.mode, st.status, st.messages, st.run, st.question, st.waiting, st.notice]);
        if (alive && sig !== drawn) {
          drawn = sig;
          draw(st);
        }
      }
    } catch (e) {
      if (!drawn) fill(body, h('div', { text: e.message }));
    }
    busy = false;
    if (alive && open) timer = setTimeout(poll, wait);
  }
  return {
    el,
    ask,
    get open() { return open; },
    toggle(on) {
      open = on;
      el.hidden = !on;
      if (!on && place) {
        // closed without asking: the red outline has no use any more
        this.pointed('');
        onMarkDone();
      }
      if (on) {
        if (!drawn) fill(body, h('div', { class: 'muted', text: 'Connecting to Jarvis…' }));
        poll();
      } else {
        input.blur();
        window.speechSynthesis?.cancel();
      }
      onSize();
    },
    /** The person circled something: the next question is about that. */
    pointed(words) {
      place = words;
      chips.hidden = !words;
      input.placeholder = words ? 'Ask about the red circle…' : 'Ask Jarvis…';
    },
    hearing(on, text) {
      mic.classList.toggle('on', on);
      mic.setAttribute('aria-label', on ? 'Stop listening' : 'Speak to Jarvis');
      if (on) input.value = text || '';
      input.placeholder = on ? 'Listening…' : 'Ask Jarvis…';
    },
    end() {
      alive = false;
      clearTimeout(timer);
      window.speechSynthesis?.cancel();
    },
  };
}
