const WebSocket = require("ws");
const { isDeepStrictEqual } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { validate, local } = require("./commands");
const { matchLabel, readWords } = require("./pointing");
const { isLoud } = require("./speech");
const { google, router } = require("./gemini-wire");
const { liveModels } = require("./providers");
const { operations: windowOps } = require("./window-control");
const { missedClick } = require("./controls/guard");

const jpeg = "data:image/jpeg;base64,";
const frameInterval = 1000;
// How long a finished sentence stays unchanged before a command in it runs.
const quickPause = 420;
// Commands that mean exactly what was said. Clicks and typing are not here:
// those need the AI to look at the screen.
const quickActions = new Set([
  ...windowOps,
  "system",
  "open",
  "open_project",
  "scroll",
  "tab",
  "chess_move",
]);
const quickKeys =
  /^(?:(?:new|next|previous|last|close|reopen)\b.*\btab|tab (?:band karo|\d)|(?:naya|agla|pichla) tab|go (?:back|forward)|(?:reload|refresh)(?: page)?|page (?:up|down)|(?:show|go to) (?:the )?desktop|desktop dikhao|(?:switch|next) window|zoom (?:in|out))$/i;

// Before the socket opens, a transport error says nothing about the API key.
// Match only known codes. The error text can contain a credential or URL.
function openingFailure(code) {
  switch (code) {
    case "ECONNREFUSED":
      return "The Gemini Live connection was refused. Check your network or proxy settings.";
    case "ENETUNREACH":
    case "EHOSTUNREACH":
    case "ENETDOWN":
      return "Could not reach Gemini Live. Check your network or proxy settings.";
    case "CERT_NOT_YET_VALID":
    case "CERT_HAS_EXPIRED":
    case "CERT_REVOKED":
    case "CERT_UNTRUSTED":
    case "CERT_REJECTED":
    case "CERT_SIGNATURE_FAILURE":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_GET_ISSUER_CERT":
    case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "ERR_TLS_CERT_ALTNAME_INVALID":
      return "Could not verify the Gemini Live server certificate. Check your device clock or contact your network administrator.";
    default:
      return "Gemini Live connection failed. Try again.";
  }
}

// One capture at a time. Skip unchanged background frames.
// A tool result must never be paired with a frame taken before the action.
class ScreenStream {
  constructor(frame, send, error) {
    this.frame = frame;
    this.send = send;
    this.error = error;
    this.lastSent = -Infinity;
    this.pace = frameInterval;
    this.controller = new AbortController();
  }
  close() {
    clearTimeout(this.timer);
    this.controller.abort();
    this.previous = null;
  }
  async update(inline = false) {
    const { signal } = this.controller;
    while (this.reading) await this.reading;
    if (signal.aborted) return;
    clearTimeout(this.timer);
    this.reading = this.capture(signal, inline);
    try {
      return await this.reading;
    } finally {
      this.reading = null;
      if (!signal.aborted && this.continuous)
        this.timer = setTimeout(
          () => this.update().catch(this.error),
          this.pace,
        );
    }
  }
  // A voice needs little of the upload, a picture a lot. Give the pictures at
  // most a quarter of it, so on a slow connection the voice is never late.
  async drained(signal) {
    const start = performance.now();
    while (this.backlog?.() > 16384 && performance.now() - start < 8000)
      await delay(40, null, { signal }).catch(() => {});
    this.pace = Math.min(
      12000,
      Math.max(frameInterval, (performance.now() - start) * 4),
    );
  }
  async capture(signal, inline) {
    // Something is still on its way. Another picture would only hold it up.
    if (!inline && this.previous && this.backlog?.() > 32768) return;
    let frame = await this.frame(this.continuous);
    // Gemini's ordered content and tool responses accept an inline image.
    // This keeps a new observation tied to the exact request that needs it.
    if (inline && !signal.aborted) {
      if (!frame?.startsWith(jpeg))
        throw Error("Missing Gemini Live screen frame.");
      this.previous = frame;
      return frame.slice(jpeg.length);
    }
    if (signal.aborted || !frame || this.previous === frame) return;
    const wait = this.lastSent + frameInterval - performance.now();
    if (wait > 0) {
      // A just-completed action may still have the same view. In that case
      // we already returned above, without holding up the tool response.
      await delay(Math.ceil(wait), null, { signal }).catch(() => {});
      if (signal.aborted) return;
      frame = await this.frame(this.continuous);
    }
    if (signal.aborted || !frame || this.previous === frame) return;
    if (!frame.startsWith(jpeg))
      throw Error("Gemini Live needs a JPEG screen frame.");
    this.send(frame.slice(jpeg.length));
    this.lastSent = performance.now();
    this.previous = frame;
    if (this.backlog?.() > 16384) await this.drained(signal);
  }
}

class Gemini {
  constructor(key, callbacks, Socket = WebSocket) {
    Object.assign(this, callbacks);
    this.Socket = Socket;
    this.direct = this.provider === "gemini";
    if (!liveModels[this.provider]?.includes(this.model))
      throw Error("Choose a Gemini Live model in Settings.");
    if (
      !key ||
      (!this.direct && !key.startsWith("sk-or-")) ||
      (this.direct && key.startsWith("sk-"))
    )
      throw Error(
        this.direct
          ? "Add a Google Gemini API key in Settings."
          : "Add an OpenRouter API key in Settings.",
      );
    this.wire = (this.direct ? google : router)(
      key,
      this.model,
      this.preferences,
    );
    this.rate = this.wire.rate;
    this.seen = new Set();
  }
  async voiceReady() {
    await this.connect();
  }
  connect() {
    if (this.closed) return Promise.resolve();
    return (this.connection ??= this.open());
  }
  open(retry = true) {
    return new Promise((resolve, reject) => {
      const { url, headers } = this.wire;
      const ws = (this.ws = new this.Socket(url, {
        headers,
        perMessageDeflate: false,
        handshakeTimeout: 10000,
      }));
      const current = () => !this.closed && ws === this.ws;
      const fail = (message) => {
        if (!current()) return;
        if (this.ready) this.fail(message);
        else {
          reject(Error(message));
          this.disconnect();
        }
      };
      const setup = () => this.send(this.wire.setup(this.handle));
      this.finishConnect = resolve;
      this.timeout = setTimeout(
        () => fail("Gemini Live connection timed out."),
        15000,
      );
      const retryHandshake = () => {
        // No session was established, so no input or action is replayed.
        this.finishConnect = null;
        this.disconnect({ keepDeadline: true });
        const retrying = delay(400).then(() =>
          this.closed || this.connection !== retrying
            ? undefined
            : this.open(false),
        );
        this.connection = retrying;
        resolve(retrying);
      };
      let opened = false;
      ws.on("open", () => {
        opened = true;
        if (current() && this.direct) setup();
      });
      ws.on("error", (error) => {
        if (!current()) return;
        // The socket URL may contain a key. Never display the raw error.
        // ws emits a code-less handshake timeout before the setup timer fires.
        if (
          !opened &&
          (error?.code === "ETIMEDOUT" ||
            error?.message === "Opening handshake has timed out")
        )
          return fail("Gemini Live connection timed out.");
        switch (error?.code) {
          case "ECONNRESET":
            if (retry && !opened) return retryHandshake();
            return fail(
              "Gemini Live connection was reset. Check your network and try again.",
            );
          case "ENOTFOUND":
          case "EAI_AGAIN":
            return fail(
              "Could not resolve the Gemini Live server. Check your network and DNS.",
            );
          default:
            if (!opened) {
              const message = openingFailure(error?.code);
              return fail(this.tr?.(message) ?? message);
            }
            fail(
              "Gemini Live connection failed. Check your network and API key.",
            );
        }
      });
      ws.on("unexpected-response", (_, res) => {
        res.resume();
        if (!current()) return;
        if (retry && res.statusCode === 503) return retryHandshake();
        fail(
          {
            401: "Check your Gemini Live provider key.",
            402: "OpenRouter needs more credits.",
            403: "Check your API key and access to this Live model.",
            429: "Gemini Live rate limit reached. Try again shortly.",
            503: "Gemini Live is temporarily unavailable. Try again shortly.",
          }[res.statusCode] ||
            "Gemini Live refused the connection (" + res.statusCode + ").",
        );
      });
      ws.on("close", (code) => {
        if (!current()) return;
        // Before the session began, this can only be about the setup.
        if (retry && !this.ready && this.wire.sharp && [1007, 1008].includes(code)) {
          this.wire.sharp = false;
          return retryHandshake();
        }
        fail(
          code === 1008 || code === 1007
            ? "Check your API key and access to " + this.model + "."
            : "Gemini Live disconnected. Start again to reconnect.",
        );
      });
      ws.on("message", (data) => {
        if (!current()) return;
        let event;
        try {
          event = this.wire.read(JSON.parse(data));
        } catch {
          return fail("Invalid Gemini Live message.");
        }
        if (event.error)
          return fail(
            "Gemini Live request failed. Check model access and quota.",
          );
        if (event.setup) return setup();
        if (event.ready && !this.ready) {
          clearTimeout(this.timeout);
          this.ready = true;
          this.finishConnect = null;
          this.screen = new ScreenStream(
            this.frame,
            (data) => this.send(this.wire.image(data)),
            (e) => fail(e.message),
          );
          this.screen.backlog = () => ws.bufferedAmount || 0;
          if (this.streaming) this.startVideo();
          resolve();
          return;
        }
        if (this.ready)
          this.receive(event).catch((e) => {
            if (current()) this.recover(e.message);
          });
      });
    });
  }
  send(message) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(message));
  }
  startVideo() {
    const screen = this.screen;
    screen.continuous = true;
    screen.update().catch((e) => {
      if (screen === this.screen) this.fail(e.message);
    });
  }
  audio(bytes) {
    if (this.closed || !this.ready) return;
    const data = Buffer.from(bytes);
    if (data.length !== this.rate / 25) return;
    if (!this.streaming) {
      this.streaming = true;
      this.startVideo();
    }
    // Bound the backlog on a slow uplink. Acting on seconds-old input is unsafe.
    if (this.ws.bufferedAmount > 1024 * 1024)
      return this.fail("Gemini Live upload stalled. Check your connection.");
    this.send(this.wire.audio(data.toString("base64")));
    // Some utterances get no server event at all. Use the 20 ms microphone
    // blocks only for feedback, never to authorize a desktop action.
    if (!this.turn && this.missed) {
      if (isLoud(data)) {
        this.inputRun = (this.inputRun || 0) + 1;
        if (this.inputRun >= 8 || this.quietBlocks != null)
          this.quietBlocks = 0;
      } else {
        this.inputRun = 0;
        if (this.quietBlocks != null && ++this.quietBlocks >= 300) {
          this.quietBlocks = null;
          this.speaking = false;
          this.missed();
          this.renewIfIdle();
        }
      }
    }
    // OpenRouter can deliver speech_stopped without a speech_started event.
    // Cancel a running batch locally while the provider detects the new turn.
    if (!this.direct && this.turn) {
      this.loud = isLoud(data) ? this.loud + 1 : 0;
      if (this.loud >= 4) this.barge();
    }
  }
  begin() {
    this.inputRun = 0;
    this.quietBlocks = null;
    this.turn?.controller.abort();
    const turn = (this.turn = {
      rounds: 0,
      reply: "",
      controller: new AbortController(),
    });
    this.loud = 0;
    this.arm();
    this.prepare?.();
    this.status("Thinking…");
    this.deadline(turn);
    return turn;
  }
  // Count only pauses after delivered characters. Reserving time for the
  // whole string would also extend approval waits and stalled actions.
  typingPause(ms) {
    if (this.turn?.pending) this.turn.pacing += ms;
  }
  deadline(turn) {
    clearTimeout(this.timer);
    turn.pacing = 0;
    const expire = () => {
      if (this.turn !== turn) return;
      if (turn.pacing) {
        this.timer = setTimeout(expire, turn.pacing);
        turn.pacing = 0;
        return;
      }
      this.fail("Gemini Live timed out. Start again to retry.");
    };
    this.timer = setTimeout(expire, 30000);
  }
  async ask(text) {
    if (this.closed) return;
    const turn = this.begin();
    turn.preparing = true;
    await this.connect();
    if (this.turn !== turn) return;
    const data = await this.screen.update(this.direct);
    if (this.turn !== turn) return;
    if (!this.screen.previous?.startsWith(jpeg))
      throw Error("Gemini Live needs a JPEG screen frame.");
    this.expect(turn, text);
    const hint = this.observe && (await this.observe(this.screen.previous));
    if (this.turn !== turn) return;
    turn.observed = true;
    turn.preparing = false;
    for (const message of this.wire.text(
      hint ? hint + "\n" + text : text,
      data,
    ))
      this.send(message);
  }
  // Only constrain the next tool call. A transcript never triggers input by itself.
  expect(turn, raw) {
    if (turn.rounds || typeof raw !== "string") return;
    const text = raw
      .trim()
      .replace(/[.!?]+$/, "")
      .trim();
    const step = local(text, this.language);
    turn.quick =
      step &&
      (quickActions.has(step.action) ||
        (step.action === "press" && quickKeys.test(text)))
        ? step
        : null;
    turn.builtin =
      step?.action === "scroll" ||
      ["save_screenshot", "select_file", "attach_file"].includes(
        step?.action,
      ) ||
      /^press space$/i.test(text) ||
      windowOps.includes(step?.action)
        ? step
        : null;
    turn.target = /^(?:point (?:at|to)|highlight) (?:the )?(.{1,120})$/i.exec(
      text,
    )?.[1];
    if (turn.target && this.screen?.previous) {
      turn.reading = this.findLabel(
        this.screen.previous,
        turn.target,
        turn.controller.signal,
        turn,
      );
    }
  }
  // A plain command, such as "volume 40" or "open Spotify", runs as soon as
  // the sentence is over. The AI heard it too; its own call is answered as
  // done, so nothing runs twice.
  quicken(turn) {
    clearTimeout(this.quickTimer);
    if (!this.streaming || !this.direct || !turn.quick || turn.late) return;
    this.quickTimer = setTimeout(() => {
      if (this.turn !== turn || this.speaking || turn.pending || turn.rounds)
        return;
      this.runQuick(turn, turn.quick).catch((e) => {
        if (this.turn === turn) this.recover(e.message);
      });
      // Google has already decided that the sentence is over.
    }, turn.ended ? 40 : quickPause);
  }
  async runQuick(turn, step) {
    turn.quickRunning = turn.pending = new Set();
    this.stopAudio?.();
    const output = await this.act([step], true);
    if (this.turn !== turn) return;
    turn.pending = turn.quickRunning = null;
    // It could not be done directly. The AI goes on with the request.
    if (/ did not work: /.test(output || "")) {
      turn.quick = null;
      return this.deadline(turn);
    }
    this.turn = null;
    turn.controller.abort();
    clearTimeout(this.timer);
    this.quickAt = performance.now();
    // The AI's answer to this sentence may still be on its way.
    this.owed = !turn.answered;
    this.acknowledge?.();
    this.done(output || "Done");
    this.renewIfIdle();
  }
  alreadyDone(calls) {
    const fresh = calls.filter((c) => typeof c.id === "string" && c.id);
    for (const c of fresh) this.seen.add(c.id);
    if (!fresh.length) return;
    for (const message of this.wire.results(
      fresh.map((c) => ({
        id: c.id,
        name: "desktop",
        response: { output: "Jarvis has already done this. Do not repeat it." },
      })),
      null,
      true,
    ))
      this.send(message);
  }
  // Transcript fragments refine the target on one frame. Read its words once
  // per turn, so the cache ends with the turn.
  findLabel(frame, text, signal, turn = {}) {
    if (turn.ocr?.frame !== frame)
      turn.ocr = { frame, words: this.readWords(frame, signal) };
    return turn.ocr.words.then(
      (r) => r && matchLabel(r.words, text, r.width, r.height),
    );
  }
  readWords(frame, signal) {
    return readWords(frame, signal);
  }
  async receive(e) {
    if (e.resume) this.handle = e.resume.resumable ? e.resume.newHandle : null;
    if (e.renew) {
      this.renew = true;
      return this.renewIfIdle();
    }
    if (e.cost != null) this.cost?.(e.cost);
    if (e.started) this.speaking = true;
    if (e.started || e.interrupted) this.owed = false;
    // What still arrives for a command that has already run.
    if (this.owed && !this.turn) {
      if (e.calls?.length) this.alreadyDone(e.calls);
      if (e.done) this.owed = false;
      if (performance.now() - this.quickAt < 1200 || !e.transcript?.trim())
        return;
      this.owed = false;
    }
    if (
      e.started ||
      e.interrupted ||
      e.cancelled?.some((id) => this.turn?.pending?.has(id))
    ) {
      this.barge();
      // A new utterance may arrive alongside cancellation of the previous one.
      if (!e.transcript?.trim()) return;
      e = { spoken: true, transcript: e.transcript };
    }
    if (e.spoken && this.streaming) {
      this.speaking = false;
      if (!this.turn) this.begin();
      if (!e.transcript) {
        this.turn.ended = true;
        this.quicken(this.turn);
      }
    }
    const turn = this.turn;
    // Never let a frame, a greeting or a late response initiate desktop input.
    if (!turn || turn.preparing) return;
    if (e.transcript && this.streaming) {
      // Google streams input transcription in fragments; OpenRouter sends it whole.
      turn.heard = this.direct
        ? (turn.heard || "") + e.transcript
        : e.transcript;
      this.expect(turn, turn.heard);
      this.heard?.(turn.heard);
      this.deadline(turn);
      this.quicken(turn);
    }
    // The app is answering this one itself. What the AI says over it is a guess.
    if (turn.quick && this.direct && (turn.quickRunning || turn.ended)) {
      if (turn.quickRunning || !turn.rounds) {
        e.audio = null;
        e.delta = null;
      }
    }
    if (turn.toolTurn && !turn.pending && (e.delta || e.audio?.length))
      turn.toolTurn = false;
    if (this.streaming && e.audio?.length) {
      for (const chunk of e.audio) {
        if (isLoud(chunk)) turn.audible = true;
        this.playAudio?.(chunk);
      }
      this.deadline(turn);
    }
    if (e.delta) {
      turn.reply += e.delta;
      this.status(turn.reply);
      // Audio playback can outlast the transcript by more than a second.
      if (!turn.previewed && !turn.rounds && turn.reply.trim()) {
        turn.previewed = true;
        this.preview?.(turn.reply);
      }
      this.deadline(turn);
    }
    if (e.calls?.length && turn.quickRunning) return this.alreadyDone(e.calls);
    if (e.done && turn.quickRunning) turn.answered = true;
    if (e.calls?.length) return this.execute(turn, e.calls);
    if (e.done) {
      // Native NON_BLOCKING tools close the originating model turn before
      // generating a follow-up. The router folds the calls into response.done.
      if (turn.toolTurn) {
        turn.toolTurn = false;
        return;
      }
      if (turn.pending) return;
      turn.controller.abort();
      this.turn = null;
      clearTimeout(this.timer);
      const reply = turn.reply.trim();
      if (this.streaming && !turn.rounds && !reply && !turn.audible) {
        if (this.missed) this.missed();
        else this.done("Didn’t catch that. Try again?");
      } else
        this.done(
          reply || (turn.audible && !turn.rounds ? "Voice reply" : "Done"),
        );
      this.renewIfIdle();
    }
  }
  renewIfIdle() {
    if (!this.renew || this.turn || this.speaking || this.closed) return;
    this.renew = false;
    this.disconnect();
    this.connect().catch((err) => this.fail(err.message));
  }
  async execute(turn, calls) {
    if (calls.every((c) => this.seen.has(c.id))) return;
    const single = !!(turn.builtin || turn.target);
    if (single && turn.pending) return;
    // A call that overlaps a running one, or one past the step limit, is
    // answered as skipped. Closing the session would end hands-free voice.
    if (turn.pending || turn.rounds + calls.length > 40) {
      const fresh = calls.filter((c) => typeof c.id === "string" && c.id);
      for (const c of fresh) this.seen.add(c.id);
      const output = turn.pending
        ? "Skipped: another action is still running. Wait for its result."
        : "Stopped after many steps. Tell the user in one short sentence what is left.";
      if (fresh.length)
        for (const message of this.wire.results(
          fresh.map((c) => ({
            id: c.id,
            name: "desktop",
            response: { output },
          })),
          null,
          true,
        ))
          this.send(message);
      if (turn.pending) return;
      this.turn = null;
      turn.controller.abort();
      clearTimeout(this.timer);
      this.done("Stopped after many steps. Say continue to go on.");
      this.renewIfIdle();
      return;
    }
    const ids = new Set();
    const batches = calls.map((c) => {
      if (
        c.name !== "desktop" ||
        typeof c.id !== "string" ||
        !c.id ||
        ids.has(c.id) ||
        this.seen.has(c.id)
      )
        throw Error("Invalid Gemini Live tool call.");
      ids.add(c.id);
      // An exact spoken close request identifies the app. Never pass a
      // generic Alt+F4 keystroke to whichever app happens to be focused.
      const steps = c.args?.steps;
      if (
        turn.builtin?.action === "close_window" &&
        Array.isArray(steps) &&
        steps.length === 1 &&
        steps[0]?.action === "press" &&
        typeof steps[0].text === "string" &&
        /^alt\s*\+\s*f4$/i.test(steps[0].text)
      )
        return validate([turn.builtin]);
      return validate(c.args?.steps);
    });
    if (!this.screen.previous && this.streaming && this.screen.reading) {
      await this.screen.reading;
      if (this.turn !== turn || turn.pending) return;
    }
    if (!this.screen.previous)
      throw Error("Waiting for a screen image. Retry your request.");
    if (single) {
      const first = batches[0][0];
      if (turn.builtin) {
        // Use the named window instead of sending a shortcut to the wrong app.
        const windowOp = windowOps.includes(turn.builtin.action);
        if (
          first.action !== turn.builtin.action &&
          !(
            turn.builtin.action === "save_screenshot" &&
            first.action === "copy_region"
          ) &&
          !(windowOp && ["click", "press", "move"].includes(first.action))
        )
          throw Error("Action did not match the spoken command.");
        batches[0] = validate([turn.builtin]);
      } else if (!["label", "box"].includes(first.action)) {
        throw Error("A pointing request can only draw a marker.");
      } else batches[0] = [first];
    }
    // Live providers can retry an action with a new call ID before the
    // updated screen arrives. Don't apply an identical input twice.
    // Later, with that screen seen, the same key, scroll or button can be the
    // next step of the task. Whatever sends, pays or deletes never repeats.
    const same =
      batches.flat().some((s) => s.action !== "wait") &&
      isDeepStrictEqual(turn.previous, batches);
    const repeat =
      same &&
      (performance.now() - turn.answeredAt < 700 ||
        batches.flat().some((s) => s.effect && s.effect !== "none"));
    if (repeat && (turn.skipped || 0) >= 3) {
      this.turn = null;
      turn.controller.abort();
      clearTimeout(this.timer);
      this.done("I got stuck on the same step. Tell me what to do next.");
      this.renewIfIdle();
      return;
    }
    turn.previous = batches;
    turn.skipped = repeat ? (turn.skipped || 0) + 1 : 0;
    turn.pending = ids;
    turn.toolTurn = this.direct;
    turn.rounds += calls.length;
    for (const id of ids) this.seen.add(id);
    const results = [];
    try {
      // Live audio has no initial text turn. Keep the first lookup local.
      if (!turn.observed && this.observe) {
        await this.observe(this.screen.previous, false);
        if (this.turn !== turn) return;
        turn.observed = true;
      }
      let needsScreen = false;
      for (const [i, steps] of batches.entries()) {
        if (needsScreen && !single) {
          results.push({
            id: calls[i].id,
            name: "desktop",
            response: {
              output:
                "Skipped. Inspect the current screen before continuing this task.",
            },
          });
          continue;
        }
        const skip = repeat || (i > 0 && single);
        let input = steps;
        if (!skip && turn.target && turn.reading) {
          const point = await turn.reading;
          if (this.turn !== turn) return;
          if (point)
            input = validate([
              { action: "label", text: turn.target, ...point },
            ]);
        }
        const output = skip
          ? "This action already ran, so the duplicate was skipped. Look at the new screen: if the request is complete, say so in one sentence; if not, take the next step or try a different way."
          : await this.act(input);
        const missed =
          typeof output === "string" && output.includes(missedClick);
        // A moved button can have the same label on the refreshed screen.
        // Only a single unsent click can be reissued, never a partial batch.
        if (
          missed &&
          batches.length === 1 &&
          input.length === 1 &&
          input[0].action.includes("click") &&
          !turn.retriedMiss
        ) {
          turn.previous = null;
          turn.retriedMiss = true;
        }
        needsScreen =
          missed ||
          input.some(
            (s) =>
              ["gmail_compose", "select_file", "attach_file"].includes(
                s.action,
              ) ||
              (s.action === "save_screenshot" && s.text === "choose") ||
              s.effect === "send",
          );
        if (this.turn !== turn) return;
        results.push({
          id: calls[i].id,
          name: "desktop",
          response: { output: output || "Executed" },
        });
      }
      // The app already knows when an exact one-step request is complete.
      // Acknowledge it without asking the model to act or narrate again.
      if (single) {
        for (const message of this.wire.results(results, null, true))
          this.send(message);
        this.turn = null;
        turn.controller.abort();
        clearTimeout(this.timer);
        const output = results[0].response.output;
        if (/^(That request|The \w+ step) did not work:/.test(output)) {
          this.done(output.split(" Look at the new screenshot")[0]);
          this.renewIfIdle();
          return;
        }
        if (this.streaming && !turn.audible) this.acknowledge?.();
        this.done(
          turn.target
            ? "Marked · " + turn.target
            : windowOps.includes(turn.builtin?.action) ||
                ["save_screenshot", "select_file", "attach_file"].includes(
                  turn.builtin?.action,
                )
              ? results[0].response.output
              : "Done",
        );
        this.renewIfIdle();
        return;
      }
      this.arm();
      const data = await this.screen.update(this.direct);
      if (this.turn !== turn) return;
      const hint = this.observe && (await this.observe(this.screen.previous));
      if (this.turn !== turn) return;
      if (hint) results.at(-1).response.output += "\n" + hint;
      turn.pending = null;
      turn.answeredAt = performance.now();
      this.deadline(turn);
      for (const message of this.wire.results(results, data))
        this.send(message);
    } catch (e) {
      if (this.turn === turn) throw e;
    }
  }
  barge() {
    this.stopAudio?.();
    if (!this.turn) return;
    this.turn.controller.abort();
    this.turn = null;
    clearTimeout(this.timer);
    this.cancel();
    this.done("Listening…");
  }
  interrupt() {
    this.stopAudio?.();
    this.turn?.controller.abort();
    this.cancel();
    if (this.turn || this.speaking) {
      this.turn = null;
      this.speaking = false;
      this.handle = null;
      this.disconnect();
      if (this.streaming) this.connect().catch((e) => this.fail(e.message));
    }
  }
  disconnect({ keepDeadline = false } = {}) {
    this.inputRun = 0;
    this.quietBlocks = null;
    clearTimeout(this.timeout);
    clearTimeout(this.quickTimer);
    this.owed = false;
    if (!keepDeadline) clearTimeout(this.timer);
    this.screen?.close();
    this.screen = null;
    this.ready = false;
    this.connection = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.finishConnect?.();
    this.finishConnect = null;
  }
  close() {
    this.stopAudio?.();
    this.turn?.controller.abort();
    this.closed = true;
    this.turn = null;
    this.disconnect();
    this.handle = null;
  }
  // One request went wrong while the connection is fine. In a conversation
  // that ends the request, not the conversation.
  recover(message) {
    if (this.closed) return;
    if (!this.streaming || !this.direct || !this.ready || this.ws?.readyState !== 1)
      return this.fail(message);
    this.trouble?.(message);
    const { turn } = this;
    clearTimeout(this.quickTimer);
    clearTimeout(this.timer);
    this.turn = null;
    turn?.controller.abort();
    this.stopAudio?.();
    this.cancel();
    this.done(
      /^Paused · /.test(message)
        ? "Paused. You took over."
        : "That didn’t work. Try again.",
    );
    this.renewIfIdle();
  }
  fail(message) {
    if (this.closed) return;
    this.close();
    this.error(message);
  }
}
module.exports = { Gemini };
