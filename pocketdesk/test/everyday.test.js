// Tests for the everyday features: routines, the daily summary, search, photo backup and the bundled Jarvis folder.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pocketdesk-every-'));
const home = path.join(tmp, 'home');
const projects = path.join(tmp, 'projects');
const dataDir = path.join(tmp, 'data');
for (const d of [path.join(home, '.claude', 'projects'), path.join(home, 'Documents', 'AppData'), path.join(projects, 'shop', 'node_modules'), path.join(projects, 'shop', 'src')]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(home, 'Documents', 'Budget report.xlsx'), 'x');
fs.writeFileSync(path.join(home, 'Documents', 'AppData', 'report-cache.txt'), 'x');
fs.writeFileSync(path.join(projects, 'shop', 'src', 'report.js'), 'x');
fs.writeFileSync(path.join(projects, 'shop', 'report.pem'), 'secret');
fs.writeFileSync(path.join(projects, 'shop', 'node_modules', 'report-lib.js'), 'x');
fs.writeFileSync(path.join(home, '.claude.json'), '{}');
process.env.POCKETDESK_HOME = home;
const cfgFile = path.join(tmp, 'config.json');
fs.writeFileSync(cfgFile, JSON.stringify({ port: 0, roots: [{ name: 'Projects', path: projects }, { name: 'Home', path: home }], dataDir, maxUploadBytes: 1000 }));

const { loadConfig, APP_DIR } = await import('../lib/config.js');
const { createApp } = await import('../server.js');
const { Routines, dueAt } = await import('../lib/routines.js');
const { Daily } = await import('../lib/daily.js');
const { Jarvis } = await import('../lib/jarvis.js');
const cfg = loadConfig(cfgFile);

const pushed = [];
const push = { publicKey: () => 'k', notify: async (n) => pushed.push(n), subscribe: async () => {}, removeDevice: async () => {}, deviceIds: () => [], removeAll: async () => {} };
const said = [];
const ran = [];
const jarvis = { say: async (t) => { if (t === 'fail') throw new Error('Jarvis is busy'); said.push(t); return { ok: true }; }, call: async () => ({}), awake: () => false, launcher: () => null };
const app = createApp(cfg, { push, jarvis, deskRun: async (c, a) => { ran.push([c, ...a]); return { stdout: '' }; }, tailscaleRun: async () => ({ stdout: '{}' }), lockScreenFn: async () => {} });
let server;
let base;
let cookie;
before(async () => {
  server = http.createServer((req, res) => app.handle(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = server.address().port;
  const { code } = app.auth.newPairingCode();
  cookie = (await req('POST', '/api/pair', { code, name: 'My: phone.' }, { cookie: '' })).headers['set-cookie'][0].split(';')[0];
});
after(async () => {
  await app.tasks.shutdown();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
function req(method, url, body, { raw, cookie: c = cookie } = {}) {
  return new Promise((resolve, reject) => {
    const data = raw ?? (body === undefined ? null : JSON.stringify(body));
    const r = http.request({ host: '127.0.0.1', port: base, method, path: url, headers: { host: 'pc.example.ts.net', 'x-forwarded-for': '100.64.0.2', 'x-pocketdesk': '1', cookie: c, ...(data ? { 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
      const parts = [];
      res.on('data', (x) => parts.push(x));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(Buffer.concat(parts).toString() || 'null') }));
    });
    r.on('error', reject);
    r.end(data);
  });
}
const at = (day, h, m = 0) => new Date(2026, 0, day, h, m).getTime(); // 5 January 2026 is a Monday

test('a set time is due on the chosen days, only once it has passed', () => {
  assert.equal(dueAt('09:00', [], at(5, 8, 59)), null);
  assert.equal(dueAt('09:00', [], at(5, 9, 5)), at(5, 9));
  assert.equal(dueAt('09:00', [2], at(5, 9, 5)), null);
  assert.equal(dueAt('09:00', [1], at(5, 9, 5)), at(5, 9));
  assert.equal(dueAt('25:00', [], at(5, 9)), null);
});

test('routines: run in order, stop at the first failure, refuse bad steps', async () => {
  const bad = async (steps, re) => { const r = await req('POST', '/api/routines', { name: 'x', steps }); assert.equal(r.status, 400); assert.match(r.body.error, re); };
  await bad([], /at least one/);
  await bad([{ type: 'url', text: 'file:///c:/x' }], /http/);
  await bad([{ type: 'power', action: 'shutdown' }], /lock or sleep/);
  await bad([{ type: 'command', text: 'a\nb' }], /one line/);
  await bad([{ type: 'command', text: 'dir', rootId: 0, rel: '../..' }], /Bad folder/);
  await bad([{ type: 'constructor' }], /Unknown step/);

  const { body: r } = await req('POST', '/api/routines', { name: 'Start work', steps: [{ type: 'jarvis', text: 'play music' }, { type: 'url', text: 'https://example.com/a' }, { type: 'jarvis', text: 'fail' }, { type: 'jarvis', text: 'never' }] });
  assert.equal((await req('POST', `/api/routines/${r.id}/run`)).status, 200);
  await app.routines.runs.get(r.id).done;
  assert.deepEqual(said, ['play music']);
  assert.ok(ran.some((x) => x.includes('https://example.com/a')));
  const { body } = await req('GET', '/api/routines');
  assert.equal(body.routines[0].run.state, 'failed');
  assert.match(body.routines[0].run.error, /Step 3: Jarvis is busy/);
  assert.equal(pushed.at(-1).title, 'Start work stopped');
  assert.equal((await req('DELETE', `/api/routines/${r.id}`)).status, 200);
});

test('routines: a command step runs in its folder', async () => {
  const { body: r } = await req('POST', '/api/routines', { name: 'List', steps: [{ type: 'command', text: 'echo hello-routine', rootId: 0, rel: 'shop' }] });
  await req('POST', `/api/routines/${r.id}/run`);
  await app.routines.runs.get(r.id).done;
  const t = app.tasks.list().find((x) => x.label === 'echo hello-routine');
  assert.ok(t.dir.endsWith('shop'));
  await req('DELETE', `/api/routines/${r.id}`);
});

test('routines: the clock starts each one once a day, not when just saved, not hours late, not after panic', async () => {
  let now = at(5, 10);
  const did = [];
  const dir = path.join(tmp, 'clock');
  const make = () => new Routines({ dataDir: dir, roots: cfg.roots }, { steps: { jarvis: async (s) => did.push(s.text) }, push, now: () => now, sleep: async () => {} });
  let r = make();
  const saved = await r.save({ name: 'Nine', steps: [{ type: 'wait', seconds: 2 }, { type: 'jarvis', text: 'nine' }], at: { time: '09:00', days: [] } });
  await r.tick();
  assert.deepEqual(did, [], 'the time had passed when it was saved');
  now = at(6, 9, 1);
  await r.tick();
  await r.runs.get(saved.id).done;
  assert.deepEqual(did, ['nine']);
  r = make(); // PocketDesk restarted in the same minute
  await r.tick();
  assert.equal(r.runs.size, 0);
  now = at(7, 12);
  await r.tick();
  assert.equal(r.runs.size, 0, 'three hours late is skipped');
  await r.halt();
  now = at(8, 9, 1);
  await r.tick();
  assert.equal(r.runs.size, 0);
  assert.equal(make().list()[0].at.on, false);
});

test('panic switches the set times of routines off', async () => {
  const calls = [];
  const a = createApp(cfg, { push, jarvis, guard: { panic: async () => ({ ok: true }), observe: async () => {} }, routines: { halt: async () => calls.push('halt') } });
  const s = http.createServer((q, w) => a.handle(q, w));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  await fetch(`http://127.0.0.1:${s.address().port}/api/panic`, { method: 'POST', headers: { 'x-pocketdesk': '1' } });
  s.close();
  assert.deepEqual(calls, ['halt']);
});

test('search finds files, projects and actions, never blocked, hidden or system files', async () => {
  const { body } = await req('GET', '/api/search?q=report');
  const names = body.files.map((f) => f.name);
  assert.deepEqual([...names].sort(), ['Budget report.xlsx', 'report.js']);
  assert.equal(names[0], 'report.js', 'the closest name comes first');
  assert.equal(body.files[0].path, 'shop/src/report.js');
  assert.equal(body.more, false);
  assert.deepEqual((await req('GET', '/api/search?q=shop+report')).body.files.map((f) => f.name), ['report.js'], 'words may be in the folder');
  assert.deepEqual((await req('GET', '/api/search?q=')).body.files, []);
});

test('photo backup keeps every photo once, by month, and never replaces one', async () => {
  const when = new Date(2026, 4, 3).getTime();
  const up = (name, data, extra = '') => req('POST', `/api/photos/upload?name=${encodeURIComponent(name)}&size=${data.length}&at=${when}${extra}`, undefined, { raw: data });
  const list = [{ name: 'a.jpg', size: 3, at: when }, { name: 'notes.txt', size: 3, at: when }];
  assert.deepEqual((await req('POST', '/api/photos/check', { files: list })).body.missing, [0]);
  assert.equal((await up('a.jpg', 'one')).status, 200);
  assert.deepEqual((await req('POST', '/api/photos/check', { files: list })).body.missing, []);
  assert.equal((await up('a.jpg', 'one')).body.have, true);
  assert.equal((await up('a.jpg', 'other')).status, 200);
  assert.equal((await up('../../evil.jpg', 'x')).status, 200);
  assert.equal((await up('run.exe', 'x')).status, 400);
  assert.equal((await up('big.jpg', 'x'.repeat(1001))).status, 413);
  assert.equal((await req('POST', `/api/photos/upload?name=cut.jpg&size=10&at=${when}`, undefined, { raw: 'abc' })).status, 400);
  const dir = path.join(home, 'Pictures', 'Phone photos', 'My phone', '2026-05');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['a (2).jpg', 'a.jpg', 'evil.jpg']);
  assert.equal(fs.readFileSync(path.join(dir, 'a.jpg'), 'utf8'), 'one');
  assert.equal(fs.statSync(path.join(dir, 'a.jpg')).mtimeMs, when);
  assert.equal((await req('GET', '/api/photos')).body.at.rel, 'Pictures/Phone photos/My phone');
});

test('today lists changed projects, and the summary goes out once in the evening', async () => {
  const dir = path.join(projects, 'shop');
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, stdio: 'pipe' });
  git('init', '-q');
  git('add', 'src');
  git('commit', '-qm', 'first');
  fs.writeFileSync(path.join(dir, 'new file.txt'), 'x');
  const { body } = await req('GET', '/api/today');
  const p = body.projects.find((x) => x.name === 'shop');
  assert.equal(p.commits, 1);
  assert.ok(p.files >= 2);
  assert.ok(p.some.length);

  let now = at(5, 20);
  const sent = [];
  const d = new Daily({ dataDir: path.join(tmp, 'daily'), roots: [] }, { sessions: { list: () => [{ id: 'a', title: 'T', updatedAt: at(5, 12), pendingCount: 1, state: 'waiting' }] }, laptopChats: { list: async () => ({ sessions: [{ id: 'b', title: 'L', updatedAt: at(5, 13) }] }) }, files: { projects: async () => [] }, git: {}, activity: { list: () => [] }, push: { notify: async (n) => sent.push(n) }, now: () => now });
  await d.tick();
  now = at(5, 21, 1);
  await d.tick();
  await d.tick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, 'Today: 1 chat waiting for you');
  assert.equal(sent[0].body, '2 Claude chats.');
  await d.set({ on: false });
  now = at(6, 21, 1);
  await d.tick();
  assert.equal(sent.length, 1);
  await assert.rejects(d.set({ time: '9pm' }), /Pick a time/);
});

test('Jarvis is found in the folder next to PocketDesk, and looking whether it is awake does not call it', () => {
  const next = path.resolve(APP_DIR, '..', 'jarvis');
  assert.equal(cfg.jarvisDir, fs.existsSync(path.join(next, 'package.json')) ? next : undefined);
  const linkFile = path.join(tmp, 'link.json');
  const j = new Jarvis({}, { linkFile });
  assert.equal(j.awake(), false);
  fs.writeFileSync(linkFile, JSON.stringify({ pid: process.pid }));
  assert.equal(j.awake(), true);
  fs.writeFileSync(linkFile, JSON.stringify({ pid: 0 }));
  assert.equal(j.awake(), false);
});
