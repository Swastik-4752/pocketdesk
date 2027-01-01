// A game controller drawn over the live screen. It presses ordinary keys and moves the mouse.
import { h, iconBtn } from './app.js';

const LAYOUTS = {
  wasd: { name: 'WASD + mouse', stick: ['w', 'a', 's', 'd'], buttons: [['Fire', 'mouseleft'], ['Aim', 'mouseright'], ['Jump', 'space'], ['R', 'r'], ['E', 'e'], ['Run', 'shift'], ['Duck', 'ctrl'], ['Esc', 'escape']] },
  arrows: { name: 'Arrow keys', stick: ['up', 'left', 'down', 'right'], buttons: [['Space', 'space'], ['Enter', 'enter'], ['Z', 'z'], ['X', 'x'], ['Shift', 'shift'], ['Ctrl', 'ctrl'], ['P', 'p'], ['Esc', 'escape']] },
};
const REPEAT_MS = 400; // the laptop lets every key go when this stops coming

export function gamePad({ send, onClose }) {
  let layout = 'wasd';
  let stickKeys = [];
  const held = new Map(); // finger -> key
  let last = '';
  let timer = null;
  const knob = h('div', { class: 'pad-knob' });
  const stick = h('div', { class: 'pad-stick', 'aria-label': 'Move' }, knob);
  const look = h('div', { class: 'pad-look', 'aria-label': 'Slide to look around' });
  const buttons = h('div', { class: 'pad-buttons' });
  const name = h('button', { class: 'live-key', type: 'button', onclick: () => use(layout === 'wasd' ? 'arrows' : 'wasd') });
  const el = h('div', { class: 'pad' }, look, stick, buttons, h('div', { class: 'pad-top' }, name, iconBtn('close', 'Close the controller', () => onClose())));
  el.hidden = true;
  // nothing here may also count as a touch on the picture
  for (const ev of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) el.addEventListener(ev, (e) => e.stopPropagation());

  function tell(force) {
    const keys = [...new Set([...stickKeys, ...held.values()])];
    const now = keys.join();
    if (now === last && !force) return;
    last = now;
    send({ t: 'pad', keys });
    clearInterval(timer);
    timer = keys.length ? setInterval(() => send({ t: 'pad', keys }), REPEAT_MS) : null;
  }
  function release() {
    stickKeys = [];
    held.clear();
    knob.style.transform = '';
    tell(true);
  }
  let stickFinger = null;
  function steer(e) {
    const r = stick.getBoundingClientRect();
    const max = r.width / 2;
    let x = (e.clientX - r.left - max) / max;
    let y = (e.clientY - r.top - max) / max;
    const far = Math.hypot(x, y);
    if (far > 1) [x, y] = [x / far, y / far];
    knob.style.transform = `translate(${x * max * 0.6}px, ${y * max * 0.6}px)`;
    const [up, left, down, right] = LAYOUTS[layout].stick;
    stickKeys = far < 0.25 ? [] : [y < -0.38 && up, x < -0.38 && left, y > 0.38 && down, x > 0.38 && right].filter(Boolean);
    tell();
  }
  stick.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    stickFinger = e.pointerId;
    stick.setPointerCapture(e.pointerId);
    steer(e);
  });
  stick.addEventListener('pointermove', (e) => e.pointerId === stickFinger && steer(e));
  const letGo = (e) => {
    if (e.pointerId !== stickFinger) return;
    stickFinger = null;
    stickKeys = [];
    knob.style.transform = '';
    tell();
  };
  stick.addEventListener('pointerup', letGo);
  stick.addEventListener('pointercancel', letGo);

  let eye = null;
  look.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    look.setPointerCapture(e.pointerId);
    eye = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  look.addEventListener('pointermove', (e) => {
    if (eye?.id !== e.pointerId) return;
    const dx = Math.round((e.clientX - eye.x) * 2.5);
    const dy = Math.round((e.clientY - eye.y) * 2.5);
    if (!dx && !dy) return;
    eye.x = e.clientX;
    eye.y = e.clientY;
    send({ t: 'look', dx, dy });
  });
  for (const ev of ['pointerup', 'pointercancel']) look.addEventListener(ev, (e) => eye?.id === e.pointerId && (eye = null));

  function use(which) {
    layout = which;
    release();
    name.textContent = LAYOUTS[which].name;
    buttons.replaceChildren(...LAYOUTS[which].buttons.map(([label, key]) => {
      const b = h('button', { class: 'pad-btn', type: 'button', text: label });
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        held.set(e.pointerId, key);
        b.classList.add('on');
        navigator.vibrate?.(8);
        tell();
      });
      const up = (e) => {
        if (!held.delete(e.pointerId)) return;
        b.classList.remove('on');
        tell();
      };
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      return b;
    }));
  }
  use(layout);
  return {
    el,
    toggle(on) {
      if (!on && !el.hidden) release();
      el.hidden = !on;
    },
    end: () => clearInterval(timer),
  };
}
