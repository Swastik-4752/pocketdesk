// Routines: several steps with one tap, or at a set time. Imports from app.js are only used inside functions.
import { h, icon, fill, api, toast, fail, app, onLeave, shell, row, list, section, empty, iconBtn, menuSheet, folderPicker } from './app.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const KINDS = {
  jarvis: { ico: 'mic', title: 'Ask Jarvis', sub: 'Open apps, play music, click things', hint: 'Open VS Code and play lo-fi music' },
  url: { ico: 'globe', title: 'Open a link', sub: 'In the laptop’s browser', hint: 'https://…' },
  command: { ico: 'code', title: 'Run a command', sub: 'In a project folder', hint: 'npm run dev' },
  claude: { ico: 'spark', title: 'Start Claude', sub: 'A new chat with this task', hint: 'What should Claude do?' },
  notify: { ico: 'bell', title: 'Send a notification', sub: 'To your phone', hint: 'Time to leave' },
  wait: { ico: 'clock', title: 'Wait', sub: 'Before the next step' },
  power: { ico: 'power', title: 'Lock or sleep', sub: 'The laptop' },
};
const place = (s) => `${app.me.roots[s.rootId]?.name || '?'}${s.rel ? ` / ${s.rel}` : ''}`;
export function when(at) {
  if (!at) return 'Only when you tap it';
  const days = !at.days.length || at.days.length === 7 ? 'every day' : at.days.join() === '1,2,3,4,5' ? 'Monday to Friday' : at.days.map((d) => DAYS[d]).join(', ');
  return at.on ? `${at.time}, ${days}` : `${at.time}, switched off`;
}
export async function runRoutine(r) {
  try {
    await api('POST', `/api/routines/${r.id}/run`);
    toast(`Started: ${r.name}`);
  } catch (e) { fail(e); }
}

export function viewRoutines(id) {
  if (id) return viewEditor(id);
  const box = h('div', {}, h('div', { class: 'small muted pad', text: 'Loading…' }));
  shell({ title: 'Routines', back: '#/home', actions: h('a', { class: 'btn primary small', href: '#/routines/new', icon: 'plus', text: 'New' }), body: box });
  let alive = true;
  let timer = null;
  let drawn = '';
  async function load() {
    clearTimeout(timer);
    let going = false;
    try {
      const { routines } = await api('GET', '/api/routines', undefined, { auto: true });
      if (!alive) return;
      going = routines.some((r) => r.run?.state === 'running');
      const sig = JSON.stringify(routines);
      if (sig !== drawn) fill(box, routines.length ? list(routines.map(line)) : empty('bolt', 'No routines yet', 'For example: open VS Code, start your project and play music, with one tap or every morning.', h('a', { class: 'btn primary', href: '#/routines/new', text: 'Make one' })));
      drawn = sig;
    } catch (e) {
      if (!drawn) fill(box, h('div', { class: 'card', text: e.message }));
    }
    if (alive) timer = setTimeout(load, going ? 1000 : 5000);
  }
  const line = (r) => {
    const on = r.run?.state === 'running';
    const sub = on ? `Step ${r.run.step} of ${r.run.total}…` : r.run?.state === 'failed' ? r.run.error : when(r.at);
    return h('div', { class: 'item' },
      h('button', { class: `lead lead-btn${on ? ' bad' : ' accent'}`, type: 'button', 'aria-label': on ? `Stop ${r.name}` : `Run ${r.name}`, onclick: async () => {
        if (on) await api('POST', `/api/routines/${r.id}/stop`).catch(fail);
        else await runRoutine(r);
        load();
      } }, icon(on ? 'stop' : 'play')),
      h('a', { class: 'grow plain-link', href: `#/routines/${r.id}` }, h('span', { class: 'row-title ellipsis', text: r.name }), h('span', { class: `row-sub${r.run?.state === 'failed' ? ' warn-text' : ''}`, text: sub })),
      icon('chevron', 'chev'));
  };
  onLeave(() => {
    alive = false;
    clearTimeout(timer);
  });
  load();
}

async function viewEditor(id) {
  const fresh = id === 'new';
  const box = h('div', { class: 'stack' }, h('div', { class: 'small muted pad', text: 'Loading…' }));
  shell({ title: fresh ? 'New routine' : 'Routine', back: '#/routines', body: box });
  let r = { name: '', steps: [], at: null };
  if (!fresh) {
    try {
      r = (await api('GET', '/api/routines')).routines.find((x) => x.id === id);
    } catch (e) {
      return fill(box, h('div', { class: 'card', text: e.message }));
    }
    if (!r) return void (location.hash = '#/routines');
  }
  const steps = r.steps.map((s) => ({ ...s }));
  let at = r.at ? { ...r.at, days: [...r.at.days] } : null;
  const name = h('input', { type: 'text', maxlength: 40, placeholder: 'Start work', value: r.name });
  const stepsBox = h('div', { class: 'stack' });
  const timeBox = h('div', { class: 'card stack' });

  const stepCard = (s, i) => {
    const k = KINDS[s.type];
    let field;
    if (s.type === 'wait') field = h('div', { class: 'row' }, h('input', { type: 'number', min: 1, max: 600, inputmode: 'numeric', value: s.seconds, 'aria-label': 'Seconds', oninput: (e) => (s.seconds = Number(e.target.value)) }), h('span', { class: 'muted', text: 'seconds' }));
    else if (s.type === 'power') field = h('select', { 'aria-label': 'What to do', onchange: (e) => (s.action = e.target.value) }, h('option', { value: 'lock', text: 'Lock the laptop', selected: s.action === 'lock' }), h('option', { value: 'sleep', text: 'Put it to sleep (the phone cannot wake it)', selected: s.action === 'sleep' }));
    else if (s.type === 'claude' || s.type === 'jarvis') field = h('textarea', { rows: 2, placeholder: k.hint, 'aria-label': k.title, value: s.text || '', oninput: (e) => (s.text = e.target.value) });
    else field = h('input', { type: 'text', placeholder: k.hint, 'aria-label': k.title, value: s.text || '', class: s.type === 'command' ? 'mono' : '', autocapitalize: s.type === 'notify' ? 'sentences' : 'off', oninput: (e) => (s.text = e.target.value) });
    const where = s.type !== 'command' && s.type !== 'claude' ? null : h('div', { class: 'row' }, h('span', { class: 'grow small muted ellipsis', text: place(s) }),
      s.type === 'command' ? h('select', { class: 'inline-select', 'aria-label': 'Shell', onchange: (e) => (s.shell = e.target.value) }, h('option', { value: 'cmd', text: 'cmd', selected: s.shell !== 'powershell' }), h('option', { value: 'powershell', text: 'PowerShell', selected: s.shell === 'powershell' })) : null,
      h('button', { class: 'btn small', type: 'button', text: 'Folder', onclick: () => where.replaceWith(folderPicker({ root: s.rootId, rel: s.rel }, (root, rel) => { Object.assign(s, { rootId: root, rel }); draw(); })) }));
    return h('div', { class: 'card stack' },
      h('div', { class: 'row' }, h('span', { class: 'lead' }, icon(k.ico)), h('strong', { class: 'grow', text: `${i + 1}. ${k.title}` }),
        i ? iconBtn('send', 'Move up', () => { [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]]; draw(); }) : null,
        iconBtn('trash', 'Remove step', () => { steps.splice(i, 1); draw(); })),
      field, where);
  };
  const add = () => menuSheet('Add a step', Object.entries(KINDS).map(([type, k]) => ({ ico: k.ico, title: k.title, sub: k.sub, run: () => {
    steps.push(type === 'wait' ? { type, seconds: 5 } : type === 'power' ? { type, action: 'lock' } : { type, text: '', ...(type === 'command' || type === 'claude' ? { rootId: 0, rel: '' } : {}) });
    draw();
  } })));
  const draw = () => fill(stepsBox, steps.map(stepCard), h('button', { class: 'btn block', type: 'button', icon: 'plus', text: 'Add a step', onclick: add }));
  const drawTime = () => fill(timeBox,
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!at?.on, onchange: (e) => {
      at = e.target.checked ? { time: '09:00', days: [], ...at, on: true } : at && { ...at, on: false };
      drawTime();
    } }), h('span', { text: 'Run at a set time' })),
    at?.on ? [
      h('input', { type: 'time', value: at.time, 'aria-label': 'Time', onchange: (e) => (at.time = e.target.value) }),
      h('div', { class: 'days' }, [1, 2, 3, 4, 5, 6, 0].map((d) => h('button', { class: `chip-link${at.days.includes(d) ? ' on' : ''}`, type: 'button', 'aria-pressed': String(at.days.includes(d)), text: DAYS[d], onclick: () => {
        at.days = at.days.includes(d) ? at.days.filter((x) => x !== d) : [...at.days, d];
        drawTime();
      } }))),
      h('div', { class: 'small muted', text: `${at.days.length ? '' : 'No day chosen means every day. '}The laptop must be on and awake. After 10 minutes it is skipped.` }),
    ] : null);
  const save = h('button', { class: 'btn primary block', type: 'button', text: 'Save', onclick: async () => {
    save.disabled = true;
    try {
      await api('POST', '/api/routines', { ...(fresh ? {} : { id }), name: name.value, steps, at });
      toast('Saved');
      location.hash = '#/routines';
    } catch (e) {
      fail(e);
      save.disabled = false;
    }
  } });
  draw();
  drawTime();
  fill(box, h('div', {}, h('label', { class: 'field', text: 'Name' }), name), section('Steps'), stepsBox, section('When'), timeBox, save,
    fresh ? null : h('button', { class: 'btn danger block', type: 'button', text: 'Delete routine', onclick: async () => {
      if (!confirm(`Delete "${r.name}"?`)) return;
      try { await api('DELETE', `/api/routines/${id}`); location.hash = '#/routines'; } catch (e) { fail(e); }
    } }));
}
