// Captures the screen and sends it to one phone as live video (WebRTC), or as single pictures when video cannot connect.
const QUALITY = {
  saver: { height: 540, fps: 15, rate: 700_000 },
  smooth: { height: 720, fps: 30, rate: 2_500_000 },
  sharp: { height: 1080, fps: 30, rate: 6_000_000 },
};
// While scrolling over a slow connection: a lighter picture, so it does not queue up on the way. It turns sharp again afterwards.
const MOVING = { height: 540, fps: 20, rate: 800_000 };
const LEAST = 250_000;
const canvas = document.createElement('canvas');
let stream = null;
let pc = null;
let channel = null;
let sender = null;
let audioSender = null;
let sound = false;
let quality = 'smooth';
let state = { locked: false, control: false, admin: false };
let link = { far: false, cap: Infinity, cutAt: 0 }; // how much the connection to the phone can take
let moving = null; // timer, set while the phone is scrolling
let applied = '';
let frames = 0;
let latest = null; // the newest picture, kept only while pictures are asked for
let reader = null;
let capturing = null;

const say = (m) => channel?.readyState === 'open' && channel.send(JSON.stringify(m));
/** Reads pictures straight from the capture: a hidden window's video element is slowed down to one a second. */
async function readFrames() {
  const mine = new MediaStreamTrackProcessor({ track: stream.getVideoTracks()[0], maxBufferSize: 1 }).readable.getReader();
  reader = mine;
  while (reader === mine) {
    const { value, done } = await mine.read();
    if (done || reader !== mine) {
      value?.close();
      break;
    }
    latest?.close();
    latest = value;
    frames++;
  }
  if (reader === mine) reader = null;
}
function endFrames() {
  reader?.cancel().catch(() => {});
  reader = null;
  latest?.close();
  latest = null;
}

async function capture() {
  const video = { frameRate: 30, cursor: 'always' };
  const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 };
  // the laptop's sound comes along when it has a sound device; it is only sent while the phone asks for it
  const next = await navigator.mediaDevices.getDisplayMedia({ video, audio }).catch(() => navigator.mediaDevices.getDisplayMedia({ video, audio: false }));
  const old = stream;
  stream = next;
  const track = next.getVideoTracks()[0];
  track.contentHint = 'detail'; // text stays sharp
  endFrames();
  if (sender) await sender.replaceTrack(track);
  await applySound();
  old?.getTracks().forEach((t) => t.stop());
  return track;
}

async function applySound() {
  await audioSender?.replaceTrack((sound && stream?.getAudioTracks()[0]) || null);
}

/** The phone reports how long things wait in the queue (ms) and the bare travel time. A growing queue means: send less. */
async function pace(lag, base) {
  if (!(lag >= 0 && base >= 0)) return;
  const most = QUALITY[quality].rate;
  const now = Date.now();
  link.far = base > 60;
  if (lag > 200 && now - link.cutAt > 700) {
    link.cutAt = now;
    let using = most;
    (await sender?.getStats())?.forEach((r) => r.type === 'outbound-rtp' && r.targetBitrate && (using = r.targetBitrate));
    link.cap = Math.max(LEAST, Math.min(link.cap, using, most) * 0.7);
  } else if (lag < 80 && link.cap < most && now - link.cutAt > 2000) {
    link.cap *= 1.06;
    if (link.cap >= most) link.cap = Infinity;
  } else return;
  await applyQuality();
}

function scrolled() {
  if (!link.far && link.cap === Infinity) return; // a fast connection needs no help
  const begins = !moving;
  clearTimeout(moving);
  moving = setTimeout(() => {
    moving = null;
    applyQuality().catch(() => {});
  }, 700);
  if (begins) applyQuality().catch(() => {});
}

async function applyQuality() {
  if (!sender) return;
  const full = QUALITY[quality];
  const light = moving != null;
  const q = {
    height: light ? Math.min(MOVING.height, full.height) : full.height,
    fps: light ? Math.min(MOVING.fps, full.fps) : full.fps,
    rate: Math.round(Math.min(link.cap, light ? MOVING.rate : Infinity, full.rate)),
  };
  const p = sender.getParameters();
  if (!p.encodings?.length) return;
  const height = stream?.getVideoTracks()[0]?.getSettings().height || 1080;
  const track = stream?.getVideoTracks()[0];
  const key = [track?.id, height, light, ...Object.values(q)].join();
  if (key === applied) return;
  applied = key;
  if (track) track.contentHint = light ? 'motion' : 'detail';
  Object.assign(p.encodings[0], { maxBitrate: q.rate, maxFramerate: q.fps, scaleResolutionDownBy: Math.max(1, height / q.height) });
  p.degradationPreference = light ? 'maintain-framerate' : 'balanced';
  await sender.setParameters(p).catch((e) => {
    applied = '';
    throw e;
  });
}

function closePeer() {
  channel = null;
  sender = null;
  audioSender = null;
  sound = false;
  clearTimeout(moving);
  moving = null;
  applied = '';
  link = { far: false, cap: Infinity, cutAt: 0 };
  pc?.close();
  pc = null;
}

const gathered = (peer, ms) => new Promise((done) => {
  if (peer.iceGatheringState === 'complete') return done();
  setTimeout(done, ms);
  peer.addEventListener('icegatheringstatechange', () => peer.iceGatheringState === 'complete' && done());
});

window.live = {
  async start(q) {
    if (Object.hasOwn(QUALITY, q)) quality = q;
    closePeer();
    state = { locked: false, control: false, admin: false };
    if (stream?.getVideoTracks()[0]?.readyState === 'live') return;
    capturing ||= capture().finally(() => (capturing = null));
    await capturing;
  },
  async offer(sdp) {
    closePeer();
    endFrames();
    const peer = new RTCPeerConnection();
    pc = peer;
    peer.ondatachannel = (e) => {
      channel = e.channel;
      channel.onmessage = (ev) => {
        let m;
        try {
          m = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (m.t === 'ping') {
          say({ t: 'pong', n: m.n });
          pace(m.lag, m.base).catch(() => {});
        } else if (m.t === 'quality') {
          if (Object.hasOwn(QUALITY, m.q)) quality = m.q;
          applyQuality().catch(() => {});
        } else if (m.t === 'sound') {
          sound = m.on === true;
          applySound().catch(() => {});
          if (sound && !stream?.getAudioTracks().length) say({ t: 'nosound' });
        } else {
          if (m.t === 'wheel') scrolled();
          window.desk.input(m);
        }
      };
      channel.onopen = () => say({ t: 'state', ...state });
      if (channel.readyState === 'open') channel.onopen();
    };
    await peer.setRemoteDescription({ type: 'offer', sdp });
    const tr = peer.getTransceivers().find((t) => t.receiver.track.kind === 'video');
    if (!tr) throw new Error('No video in the request');
    tr.direction = 'sendonly';
    sender = tr.sender;
    await sender.replaceTrack(stream.getVideoTracks()[0]);
    const at = peer.getTransceivers().find((t) => t.receiver.track.kind === 'audio');
    if (at) {
      at.direction = 'sendonly';
      audioSender = at.sender;
    }
    await peer.setLocalDescription(await peer.createAnswer());
    await applyQuality();
    await gathered(peer, 1500);
    return peer.localDescription.sdp;
  },
  /** The next picture newer than `after`, as a JPEG in base64. Waits up to 2 seconds for a change. */
  async frame(after, width) {
    const until = Date.now() + 2000;
    if (!stream) return null;
    if (!reader) readFrames().catch(() => {});
    while ((frames <= after || !latest) && Date.now() < until) await new Promise((r) => setTimeout(r, 15));
    const n = frames;
    if (!latest || n <= after) return { n };
    const w = Math.min(latest.displayWidth, Math.max(320, Number(width) || 1280));
    canvas.width = w;
    canvas.height = Math.round((w * latest.displayHeight) / latest.displayWidth);
    canvas.getContext('2d', { alpha: false }).drawImage(latest, 0, 0, canvas.width, canvas.height);
    return { n, jpeg: canvas.toDataURL('image/jpeg', 0.6).split(',')[1] };
  },
  async stats() {
    const o = { peer: pc?.connectionState || 'none', channel: channel?.readyState || 'none' };
    (await sender?.getStats())?.forEach((r) => r.type === 'outbound-rtp' && Object.assign(o, { sent: r.framesSent, fps: r.framesPerSecond || 0 }));
    return o;
  },
  control(on) {
    state.control = on;
    state.admin = false;
    say({ t: 'state', ...state });
  },
  admin(on) {
    state.admin = on;
    say({ t: 'state', ...state });
  },
  locked(on) {
    state.locked = on;
    say({ t: 'state', ...state });
  },
  async recapture() {
    if (!stream) return;
    await capture();
    await applyQuality();
  },
  stop() {
    closePeer();
    endFrames();
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  },
};
