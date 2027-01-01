// The Jarvis tab: PocketDesk passes a paired phone's requests to Jarvis over a private pipe.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pocketdesk-jarvis-'));
process.env.POCKETDESK_HOME = tmp;
const jarvisDir = path.join(tmp, 'jarvis');
fs.mkdirSync(jarvisDir);
fs.writeFileSync(path.join(jarvisDir, 'Start Jarvis.vbs'), '');
const cfgFile = path.join(tmp, 'config.json');
fs.writeFileSync(cfgFile, JSON.stringify({ port: 0, roots: [{ name: 'T', path: tmp }], dataDir: path.join(tmp, 'data'), jarvisDir }));
const { loadConfig } = await import('../lib/config.js');
const { createApp } = await import('../server.js');
const { Jarvis } = await import('../lib/jarvis.js');

const linkFile = path.join(tmp, 'phone-link.json');
const pipe = `\\\\.\\pipe\\jarvis-phone-test-${process.pid}`;
const seen = [];
const spawned = [];
const fakeJarvis = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  seen.push([req.method, req.url, req.headers['x-jarvis-secret'], body ? JSON.parse(body) : null]);
  const refuse = req.url === '/answer';
  res.writeHead(refuse ? 409 : 200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(refuse ? { error: 'That question is over' } : req.url === '/state' ? { mode: 'idle', messages: [] } : { ok: true }));
});
const cfg = loadConfig(cfgFile);
const push = { publicKey: () => 'k', notify: async () => {}, subscribe: async () => {}, removeDevice: async () => {}, deviceIds: () => [], removeAll: async () => {} };
const jarvis = new Jarvis(cfg, { linkFile, spawnFn: (...a) => (spawned.push(a), { on() {}, unref() {} }) });
const app = createApp(cfg, { jarvis, push });
const server = http.createServer((q, s) => app.handle(q, s));
before(() => new Promise((r) => server.listen(0, '127.0.0.1', r)));
after(() => { server.close(); fakeJarvis.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

function req(method, url, { body, cookie, phone = true, csrf = true } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { 'content-type': 'application/json' };
    if (csrf) headers['x-pocketdesk'] = '1';
    if (phone) Object.assign(headers, { host: 'pc.example.ts.net', 'x-forwarded-for': '100.1.1.1', 'tailscale-user-login': 'me@x.test' });
    if (cookie) headers.cookie = cookie;
    const r = http.request({ host: '127.0.0.1', port: server.address().port, method, path: url, headers }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(t), headers: res.headers }));
    });
    r.on('error', reject);
    r.end(body ? JSON.stringify(body) : undefined);
  });
}
async function pair() {
  const { code } = app.auth.newPairingCode();
  const r = await req('POST', '/api/pair', { body: { code, name: 'Phone' } });
  return r.headers['set-cookie'][0].split(';')[0];
}

test('Jarvis closed: the phone is told, and can open it', async () => {
  const cookie = await pair();
  const off = await req('GET', '/api/jarvis', { cookie });
  assert.deepEqual(off.json, { running: false, canStart: true, starting: false });
  await req('POST', '/api/jarvis/start', { cookie, body: { path: 'C:\\evil.exe' } });
  await req('POST', '/api/jarvis/start', { cookie, body: {} });
  assert.equal(spawned.length, 1, 'a second tap does not open it twice');
  assert.deepEqual(spawned[0].slice(0, 2), ['wscript.exe', [path.join(jarvisDir, 'Start Jarvis.vbs')]]);
});

test('asking while Jarvis sleeps opens it, waits until it is ready and passes the request on', async () => {
  let opened = 0;
  let ready = 0;
  const said = [];
  const j = new Jarvis(cfg, { linkFile, spawnFn: () => (opened++, { on() {}, unref() {} }) });
  j.call = async (_m, url, body) => {
    if (!opened) throw Object.assign(new Error('Jarvis is not open on the laptop'), { extra: { jarvisOff: true } });
    if (url === '/say' && ready++ < 1) throw new Error('Jarvis is still starting');
    if (url === '/say') said.push(body.text);
    return {};
  };
  await j.say('open notepad');
  assert.deepEqual([opened, said], [1, ['open notepad']]);
  // a refusal is final: it is not asked again
  j.call = async (_m, url) => {
    if (url === '/say') throw (ready++, new Error('Answer the question first'));
    return {};
  };
  ready = 0;
  await assert.rejects(j.say('x'), /Answer the question/);
  assert.equal(ready, 1);
  // it never opens: the phone hears that, not silence
  const dead = new Jarvis(cfg, { linkFile: linkFile + '.none', spawnFn: () => ({ on() {}, unref() {} }) });
  dead.openMs = 500;
  await assert.rejects(dead.say('x'), /not open/);
});

test('requests reach Jarvis with its secret, and its refusals reach the phone', async () => {
  await new Promise((r) => fakeJarvis.listen(pipe, r));
  fs.writeFileSync(linkFile, JSON.stringify({ pipe, secret: 'S3' }));
  const cookie = await pair();
  assert.equal((await req('GET', '/api/jarvis', { cookie })).json.running, true);
  assert.equal((await req('POST', '/api/jarvis/say', { cookie, body: { text: 'open notepad' } })).status, 200);
  assert.deepEqual(seen.at(-1), ['POST', '/say', 'S3', { text: 'open notepad' }]);
  const late = await req('POST', '/api/jarvis/answer', { cookie, body: { id: 'x', yes: 'true' } });
  assert.equal(late.status, 409);
  assert.equal(late.json.error, 'That question is over');
  assert.equal(seen.at(-1)[3].yes, false, 'only a real yes counts');
  assert.ok(app.activity.list().some((a) => a.action === 'Told Jarvis' && a.by === 'Phone'));
  assert.ok(!JSON.stringify((await req('GET', '/api/jarvis', { cookie })).json).includes('S3'));
});

test('strangers, other sites and locked phones cannot reach Jarvis', async () => {
  const cookie = await pair();
  const before = seen.length;
  assert.equal((await req('POST', '/api/jarvis/say', { body: { text: 'x' } })).status, 401);
  assert.equal((await req('GET', '/api/jarvis')).status, 401);
  assert.equal((await req('POST', '/api/jarvis/say', { cookie, csrf: false, body: { text: 'x' } })).status, 403);
  await app.lock.setPin('2468', 15);
  assert.equal((await req('POST', '/api/jarvis/say', { cookie, body: { text: 'x' } })).status, 423);
  await app.lock.clearPin();
  assert.equal(seen.length, before);
});

test('actions and pages pass through, and a file only by the shared folders', async () => {
  const cookie = await pair();
  await req('POST', '/api/jarvis/do', { cookie, body: { op: 'sound', value: false } });
  assert.deepEqual(seen.at(-1).slice(1), ['/do', 'S3', { op: 'sound', value: false }]);
  await req('GET', '/api/jarvis/view/chats?q=a%26b', { cookie });
  assert.equal(seen.at(-1)[1], '/view/chats?q=a%26b');
  const n = seen.length;
  assert.equal((await req('GET', '/api/jarvis/view/..%2Fsay', { cookie })).status, 404);
  assert.equal((await req('POST', '/api/jarvis/do', { cookie, body: { op: 'task-file', value: 'C:\\Windows\\win.ini' } })).status, 400);
  assert.equal((await req('POST', '/api/jarvis/file', { cookie, body: { root: 0, path: '../x' } })).status, 400);
  assert.equal(seen.length, n);
  fs.writeFileSync(path.join(tmp, 'a.txt'), 'x');
  assert.equal((await req('POST', '/api/jarvis/file', { cookie, body: { root: 0, path: 'a.txt' } })).status, 200);
  assert.ok(seen.at(-1)[3].value.endsWith('a.txt') && path.isAbsolute(seen.at(-1)[3].value));
});

test('projects are the folders that hold code', async () => {
  const cookie = await pair();
  for (const d of ['site', 'photos']) fs.mkdirSync(path.join(tmp, d));
  fs.writeFileSync(path.join(tmp, 'site', 'package.json'), '{}');
  const { json } = await req('GET', '/api/projects', { cookie });
  assert.deepEqual(json.projects.map((p) => [p.name, p.root, p.git]), [['site', 0, false]]);
});

test('only a local Jarvis pipe is ever used', async () => {
  for (const bad of ['\\\\other-pc\\pipe\\jarvis-phone-1', '\\\\.\\pipe\\docker', 'C:\\x.sock']) {
    fs.writeFileSync(linkFile, JSON.stringify({ pipe: bad, secret: 'S3' }));
    await assert.rejects(jarvis.call('GET', '/state'), /not open/);
  }
});
