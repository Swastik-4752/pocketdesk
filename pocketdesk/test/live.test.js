// Live laptop screen: who may watch, the PIN for control, when it ends, and what reaches the mouse and keyboard.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { Live, fillAddress, onlyTailnet, isTailnet } from '../lib/live.js';
import { Lock } from '../lib/lock.js';

const { Input } = createRequire(import.meta.url)('../live/input.cjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-live-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
before(() => {
  for (const f of ['node_modules/electron/dist', 'node_modules/koffi']) fs.mkdirSync(path.join(tmp, f), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'node_modules/electron/dist/electron.exe'), '');
});

function setup() {
  const dataDir = fs.mkdtempSync(path.join(tmp, 'data-'));
  const s = { clock: Date.now(), sent: [], log: [], kids: [] };
  const phone = { kind: 'device', device: { id: 'p1', name: 'Phone' } };
  const other = { kind: 'device', device: { id: 'p2', name: 'Tablet' } };
  const auth = { devices: [phone.device, other.device] };
  const lock = new Lock({ dataDir });
  const spawnFn = () => {
    const c = new EventEmitter();
    c.send = (m) => {
      s.sent.push(m);
      setImmediate(() => c.emit('message', { id: m.id, ok: true, result: m.op === 'offer' ? 'v=0' : null }));
    };
    c.disconnect = () => { c.cut = true; };
    c.kill = () => { c.killed = true; setImmediate(() => c.emit('exit')); };
    setImmediate(() => c.emit('message', { ready: true }));
    s.kids.push(c);
    return c;
  };
  const checkPin = (who, pin) => lock.unlock(who.device.id, pin).catch((e) => { throw Object.assign(e, { extra: { needPin: e.status === 401 } }); });
  const live = new Live({ dataDir, jarvisDir: tmp }, { lock, auth, checkPin, spawnFn, lockFn: async () => { s.locks = (s.locks || 0) + 1; }, now: () => s.clock, desk: { peekState: () => ({ pinNeeded: false }) }, activity: { log: (_w, a) => s.log.push(a) } });
  return Object.assign(s, { live, lock, auth, phone, other, ops: () => s.sent.map((m) => (m.op === 'control' ? `control:${m.on}` : m.op)) });
}
const win = { skip: process.platform !== 'win32' };

test('live control: refused without a PIN, needs the right PIN, and is announced to the helper only then', win, async () => {
  const t = setup();
  const { id } = await t.live.start(t.phone, {});
  await assert.rejects(t.live.control(id, t.phone, true, '1234'), (e) => e.extra?.pinMissing === true);
  await t.lock.setPin('2468');
  await assert.rejects(t.live.control(id, t.phone, true), (e) => e.extra?.needPin === true);
  await assert.rejects(t.live.control(id, t.phone, true, '0000'), (e) => e.status === 401);
  await assert.rejects(t.live.input(id, t.phone, [{ t: 'move', x: 0, y: 0 }]), (e) => e.status === 403);
  assert.ok(!t.ops().includes('control:true') && !t.ops().includes('input'));
  assert.deepEqual(await t.live.control(id, t.phone, true, '2468'), { control: true });
  await t.live.input(id, t.phone, [{ t: 'move', x: 0, y: 0 }]);
  assert.deepEqual(t.ops().slice(-2), ['control:true', 'input']);
  assert.ok(t.log.includes('Laptop control on'));
  t.live.kill();
});

test('live control: wrong PINs are limited like on the lock screen', win, async () => {
  const t = setup();
  await t.lock.setPin('2468');
  const { id } = await t.live.start(t.phone, {});
  for (let i = 0; i < 5; i++) await assert.rejects(t.live.control(id, t.phone, true, '1111'), (e) => e.status === 401);
  await assert.rejects(t.live.control(id, t.phone, true, '2468'), (e) => e.status === 429);
  t.live.kill();
});

test('live screen: one viewer at a time, and another device cannot use its session', win, async () => {
  const t = setup();
  const a = await t.live.start(t.phone, {});
  await assert.rejects(t.live.frame(a.id, t.other), (e) => e.status === 410);
  await assert.rejects(t.live.offer(a.id, t.other, 'v=0'), (e) => e.status === 410);
  await t.live.start(t.other, {});
  assert.throws(() => t.live.beat(a.id, t.phone, false), (e) => e.extra?.liveOver === true);
  assert.equal(t.kids.length, 1, 'one helper is shared');
  t.live.kill();
});

test('live screen ends when the phone goes quiet, is unpaired or locks; control ends after 10 idle minutes', win, async () => {
  const t = setup();
  await t.lock.setPin('2468');
  let { id } = await t.live.start(t.phone, {});
  await t.live.control(id, t.phone, true, '2468');
  t.clock += 11 * 60_000;
  t.live.beat(id, t.phone, false);
  t.live.check();
  assert.equal(t.live.session.control, false);
  await new Promise((r) => setImmediate(r));
  assert.equal(t.ops().at(-1), 'control:false');
  t.clock += 31_000;
  t.live.check();
  assert.equal(t.live.session, null);
  ({ id } = await t.live.start(t.phone, {}));
  t.lock.lockNow('p1');
  t.live.check();
  assert.equal(t.live.session, null, 'PIN-locked');
  await t.lock.unlock('p1', '2468');
  ({ id } = await t.live.start(t.phone, {}));
  t.auth.devices = [];
  t.live.check();
  assert.equal(t.live.session, null, 'unpaired');
  t.live.kill();
  assert.ok(t.kids.every((k) => k.killed));
});

test('video addresses: the phone address is filled in, and only Tailscale addresses are offered back', () => {
  assert.ok(isTailnet('100.64.0.2') && isTailnet('fd7a:115c:a1e0::1') && !isTailnet('100.1.2.3') && !isTailnet('192.168.1.5'));
  const offer = 'v=0\r\na=candidate:1 1 udp 2113937151 ab-12.local 50000 typ host generation 0\r\n';
  assert.match(fillAddress(offer, '100.64.0.2'), / 100\.64\.0\.2 50000 typ host/);
  assert.equal(fillAddress(offer, '8.8.8.8'), offer);
  const answer = onlyTailnet('v=0\r\na=candidate:1 1 udp 1 192.168.1.5 5 typ host\r\na=candidate:2 1 udp 1 100.64.0.1 6 typ host\r\na=mid:0\r\n');
  assert.ok(!answer.includes('192.168.1.5') && answer.includes('100.64.0.1') && answer.includes('a=mid:0'));
});

function hands() {
  const calls = [];
  const d = { mouse: (...a) => calls.push(['mouse', ...a]), key: (vk, down) => calls.push(['key', vk, down]), hold: (vk, down) => calls.push(['hold', vk, down]), unicode: (c, down) => down && calls.push(['char', String.fromCharCode(c)]), lock: () => calls.push(['lock']) };
  return { calls, input: new Input(d) };
}

test('input: nothing happens until control is allowed, and bad messages are ignored', () => {
  const { calls, input } = hands();
  input.handle({ t: 'click', x: 0.5, y: 0.5 });
  assert.equal(calls.length, 0);
  input.setAllowed(true);
  for (const m of [null, 5, {}, { t: 'click' }, { t: 'click', b: 'constructor', x: 0, y: 0 }, { t: 'move', x: 'a', y: 1 }, { t: 'key', k: 'toString' }, { t: 'key' }, { t: 'text', s: 5 }]) input.handle(m);
  assert.equal(calls.length, 0);
  input.handle({ t: 'move', x: 9, y: -1 });
  assert.deepEqual(calls, [['mouse', 0x8001, 65535, 0, 0]], 'kept on the screen');
});

test('input: shortcuts press and release in order, text is typed, a held button is let go when control ends', () => {
  const { calls, input } = hands();
  input.setAllowed(true);
  input.handle({ t: 'key', k: 'c', m: ['ctrl', 'nonsense'] });
  assert.deepEqual(calls.splice(0), [['key', 17, true], ['key', 67, true], ['key', 67, false], ['key', 17, false]]);
  input.handle({ t: 'text', s: 'hé' });
  assert.deepEqual(calls.splice(0), [['char', 'h'], ['char', 'é']]);
  input.handle({ t: 'key', k: 'l', m: ['win'] });
  assert.deepEqual(calls.splice(0), [['lock']]);
  input.handle({ t: 'down', b: 'left', x: 0, y: 0 });
  input.setAllowed(false);
  assert.deepEqual(calls.at(-1), ['mouse', 0x4, 0, 0, 0]);
});

test('input: app switcher keeps Alt down between swipes and always lets it go; touchpad pinch is Ctrl + wheel', () => {
  const { calls, input } = hands();
  input.handle({ t: 'switch', step: 1 });
  assert.equal(calls.length, 0, 'not without control');
  input.setAllowed(true);
  input.handle({ t: 'switch', step: 5 });
  assert.equal(calls.length, 0);
  input.handle({ t: 'switch', step: 1 });
  input.handle({ t: 'switch', step: -1 });
  assert.deepEqual(calls.splice(0), [['key', 18, true], ['key', 9, true], ['key', 9, false], ['key', 16, true], ['key', 9, true], ['key', 9, false], ['key', 16, false]]);
  input.handle({ t: 'switchend' });
  assert.deepEqual(calls.splice(0), [['key', 18, false]]);
  input.handle({ t: 'switch', step: 1 });
  calls.length = 0;
  input.setAllowed(false);
  assert.deepEqual(calls.splice(0), [['key', 18, false]], 'control ended in the middle of a swipe');
  input.setAllowed(true);
  input.handle({ t: 'zoom', dy: 120 });
  assert.deepEqual(calls, [['key', 17, true], ['mouse', 0x800, 0, 0, 120], ['key', 17, false]]);
});

test('voice: sentences are typed, set phrases press keys, and "Jarvis" passes the rest on', async () => {
  const { parseSpeech } = await import('../public/voice.js');
  assert.deepEqual(parseSpeech('  how are you '), [{ say: 'how are you' }]);
  assert.deepEqual(parseSpeech('Copy that.'), [{ k: 'c', m: ['ctrl'] }]);
  assert.deepEqual(parseSpeech('copy'), [{ say: 'copy' }], 'single words can still be dictated');
  assert.deepEqual(parseSpeech('please copy that file'), [{ say: 'please copy that file' }]);
  assert.deepEqual(parseSpeech('See you soon press enter'), [{ say: 'See you soon' }, { k: 'enter' }]);
  assert.deepEqual(parseSpeech('Hey Jarvis, open Notepad'), [{ jarvis: 'open Notepad' }]);
  assert.deepEqual(parseSpeech('भेज दो'), [{ k: 'enter' }]);
  assert.deepEqual(parseSpeech('delete that'), [{ erase: true }]);
  assert.deepEqual(parseSpeech(''), []);
});

test('controller: keys stay down while confirmed, change as a set, and are let go when control ends or the phone goes quiet', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { calls, input } = hands();
  input.handle({ t: 'pad', keys: ['w'] });
  assert.equal(calls.length, 0, 'not without control');
  input.setAllowed(true);
  input.handle({ t: 'pad', keys: ['w', 'shift', 'win', 'constructor', 7] });
  assert.deepEqual(calls.splice(0), [['hold', 87, true], ['hold', 16, true]], 'only known keys, never the Windows key');
  input.handle({ t: 'pad', keys: ['w', 'mouseleft'] });
  assert.deepEqual(calls.splice(0), [['hold', 16, false], ['mouse', 0x2, 0, 0, 0]]);
  t.mock.timers.tick(1000);
  input.handle({ t: 'pad', keys: ['w', 'mouseleft'] });
  t.mock.timers.tick(1000);
  assert.equal(calls.length, 0, 'confirmed in time');
  t.mock.timers.tick(300);
  assert.deepEqual(calls.splice(0), [['hold', 87, false], ['mouse', 0x4, 0, 0, 0]], 'connection lost');
  input.handle({ t: 'pad', keys: ['a'] });
  calls.length = 0;
  input.setAllowed(false);
  assert.deepEqual(calls, [['hold', 65, false]]);
});

test('voice editing: words, lines and moving the cursor, with numbers', async () => {
  const { parseSpeech } = await import('../public/voice.js');
  assert.deepEqual(parseSpeech('Delete last three words.'), [{ k: 'backspace', m: ['ctrl'], n: 3 }]);
  assert.deepEqual(parseSpeech('delete the last word'), [{ k: 'backspace', m: ['ctrl'], n: 1 }]);
  assert.deepEqual(parseSpeech('go left 2 words'), [{ k: 'left', m: ['ctrl'], n: 2 }]);
  assert.deepEqual(parseSpeech('go down'), [{ k: 'down', n: 1 }]);
  assert.deepEqual(parseSpeech('delete line'), [{ k: 'home' }, { k: 'end', m: ['shift'] }, { k: 'delete' }]);
  assert.deepEqual(parseSpeech('go to the end of the document'), [{ k: 'end', m: ['ctrl'] }]);
  assert.deepEqual(parseSpeech('go left and take the bus'), [{ say: 'go left and take the bus' }]);
  assert.equal(parseSpeech('go right 99')[0].n, 50, 'never endless');
});

test('pointing: only the viewer can mark the laptop screen, and only a place on it', win, async () => {
  const t = setup();
  const { id } = await t.live.start(t.phone, {});
  await assert.rejects(t.live.mark(id, t.other, { x: 0, y: 0, w: 0.1, h: 0.1 }), (e) => e.status === 410);
  await assert.rejects(t.live.mark(id, t.phone, { x: 0, y: 2, w: 0.1, h: 0.1 }), (e) => e.status === 400);
  await t.live.mark(id, t.phone, { x: 0.1, y: 0.2, w: 0.1, h: 0.1, extra: 1 });
  assert.deepEqual({ ...t.sent.at(-1), id: 0 }, { x: 0.1, y: 0.2, w: 0.1, h: 0.1, id: 0, op: 'mark' });
  await t.live.mark(id, t.phone, null);
  assert.equal(t.ops().at(-1), 'unmark');
  // once Jarvis has the question, the outline goes by itself, whatever the phone does
  const count = () => t.ops().filter((o) => o === 'unmark').length;
  const before = count();
  t.live.markMs = 20;
  t.live.asked();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(count(), before);
  await t.live.mark(id, t.phone, { x: 0.1, y: 0.2, w: 0.1, h: 0.1 });
  t.live.asked();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(count(), before + 1);
  t.live.kill();
});

test('private screen: needs control, stays when the phone leaves, and is still on when it comes back', win, async (c) => {
  const t = setup();
  await t.lock.setPin('2468');
  const { id } = await t.live.start(t.phone, {});
  await assert.rejects(t.live.setPrivate(id, t.phone, true), (e) => e.status === 403);
  await t.live.control(id, t.phone, true, '2468');
  await assert.rejects(t.live.setPrivate(id, t.other, true), (e) => e.status === 410);
  assert.deepEqual(await t.live.setPrivate(id, t.phone, true, false), { private: true });
  c.mock.timers.enable({ apis: ['setTimeout'] });
  await t.live.close(id, t.phone);
  c.mock.timers.tick(60_000);
  assert.ok(!t.kids[0].killed, 'the helper keeps the screen black');
  c.mock.timers.reset();
  assert.equal((await t.live.start(t.phone, {})).private, true);
  t.kids[0].emit('message', { private: false }); // Windows + L at the laptop
  assert.equal(t.live.private, false);
  assert.equal(t.locks, undefined, 'already locked there');
  t.live.kill();
});

test('private screen: a crash, the panic button or a shutdown locks Windows, never just shows the desktop', win, async () => {
  for (const how of ['crash', 'panic']) {
    const t = setup();
    const { id } = await t.live.start({ kind: 'laptop' }, {});
    await t.live.control(id, { kind: 'laptop' }, true);
    await t.live.setPrivate(id, { kind: 'laptop' }, true, false);
    if (how === 'crash') t.kids[0].emit('exit');
    else t.live.kill();
    assert.equal(t.locks, 1, how);
    assert.equal(t.live.private, false);
    if (how === 'panic') assert.ok(t.kids[0].cut && !t.kids[0].killed, 'the helper itself locks before it lifts the black screen');
    await t.live.start({ kind: 'laptop' }, {});
    assert.equal(t.kids.length, 2, 'a new helper next time');
    t.live.kill();
    assert.equal(t.locks, 1, 'not private: no lock');
  }
});

test('private screen: only the laptop\'s own keys and mouse are blocked, and Windows + L still works there', () => {
  const { Gate } = createRequire(import.meta.url)('../live/curtain.cjs');
  const g = new Gate();
  assert.equal(g.key(0x41, false, true), 'pass', 'from the phone');
  assert.equal(g.key(0x41, false, false), 'block');
  assert.equal(g.key(0x41, true, false), 'pass', 'releases pass');
  assert.equal(g.key(0x4c, false, false), 'block');
  assert.equal(g.key(0x5b, false, false), 'block');
  assert.equal(g.key(0x4c, false, false), 'lock');
  g.key(0x5b, true, false);
  assert.equal(g.key(0x4c, false, false), 'block');
  g.key(0x5b, false, true);
  assert.equal(g.key(0x4c, false, false), 'block', 'a Windows key from the phone does not count');
  assert.equal(g.mouse(false, false), 'block');
  assert.equal(g.mouse(false, true), 'pass');
});

test('private screen: Windows\' own switcher is never opened, and the window list needs control', win, async () => {
  const { calls, input } = hands();
  input.setAllowed(true);
  input.quiet = () => true;
  for (const e of [{ t: 'switch', step: 1 }, { t: 'key', k: 'Tab', m: ['alt'] }, { t: 'key', k: 'tab', m: ['shift', 'win'] }]) assert.equal(input.handle(e), false);
  assert.equal(calls.length, 0);
  assert.equal(input.handle({ t: 'key', k: 'tab', m: [] }), true, 'Tab alone still works');
  const t = setup();
  const { id } = await t.live.start({ kind: 'laptop' }, {});
  await assert.rejects(t.live.windows(id, { kind: 'laptop' }), (e) => e.status === 403);
  await t.live.control(id, { kind: 'laptop' }, true);
  await t.live.windows(id, { kind: 'laptop' });
  await assert.rejects(t.live.windows(id, { kind: 'laptop' }, '12'), (e) => e.status === 400);
  await t.live.windows(id, { kind: 'laptop' }, 12);
  assert.deepEqual(t.ops().slice(-2), ['windows', 'window']);
  await assert.rejects(t.live.windows(id, t.phone), (e) => e.status === 410);
  t.live.kill();
});
