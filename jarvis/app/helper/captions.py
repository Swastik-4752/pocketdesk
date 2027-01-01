"""Captions for the video that plays.

YouTube's own captions come first (youtube_cc.py). Without them the sound is
turned into words here.

Listens to the speaker output (never the microphone), keeps at most a few
seconds of it in memory and writes one JSON line per caption:
  {"type": "ready", "model": str, "english": bool}
  {"type": "caption", "text": str, "final": bool}
  {"type": "youtube", "text": str}     YouTube shows this itself, in the video
  {"type": "cc", "mine": bool}         whether Jarvis turned YouTube's on
On stdin comes one JSON line per video: {"title": str, "off": bool, "mine": bool,
"cloud": bool}. With "cloud" Jarvis has the words made by Google.
  {"type": "unclear"}                  sound, but no words it is sure of
  {"type": "sound", "data": str}       a quarter second of sound, only with "cloud"
  {"type": "missing", "text": str}     no speech model or library here
Nothing is saved and nothing leaves the computer."""
import base64
import json
import os
import sys
import threading
import time

from pipe import lines

RATE = 16000
NAMES = ["small", "base", "tiny", "small.en", "base.en", "tiny.en"]


def emit(data):
    sys.stdout.write(json.dumps(data) + "\n")
    sys.stdout.flush()


def load():
    from faster_whisper import WhisperModel
    for name in NAMES:
        try:
            model = WhisperModel(name, device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)
            return name, model
        except Exception:
            continue
    return None, None


video = {"title": "", "off": False, "mine": False, "cloud": False}


def commands():
    for line in lines():
        try:
            data = json.loads(line)
            video.update(title=str(data.get("title") or ""), off=bool(data.get("off")), mine=bool(data.get("mine")), cloud=bool(data.get("cloud")))
        except Exception:
            pass
    os._exit(0)  # Jarvis closed


class Shown:
    """Whether YouTube captions this video itself."""

    def __init__(self):
        self.known = None  # not known yet
        self.at = time.time()
        threading.Thread(target=self.run, daemon=True).start()

    @property
    def on(self):
        # A page that does not answer must not cost the captions.
        return False if time.time() - self.at > 8 else self.known

    @on.setter
    def on(self, value):
        self.known = value

    def run(self):
        try:
            from youtube_cc import YouTube
            page = YouTube()
        except Exception:
            self.on = False
            return
        title, last, misses = "", None, 0
        page.mine = told = video["mine"]
        while True:
            self.at = time.time()
            if video["title"] != title:
                title, last, misses, self.on = video["title"], None, 0, None
                page.mine = page.mine or video["mine"]
            if page.mine != told:
                told = page.mine
                emit({"type": "cc", "mine": told})
            if video["off"]:
                last, misses, self.on = None, 0, None
                try:
                    page.release(title)
                except Exception:
                    pass
                time.sleep(0.5)
                continue
            try:
                text = page.look(title) if title else None
            except Exception:  # the page changed while it was read
                text = last
            if text is None:
                misses += 1
                last = None
                # A page that just opened gets a few seconds for its player.
                if misses > 8 or self.on is False:
                    self.on = False
            else:
                misses, self.on = 0, True
                if text != last:
                    last = text
                    emit({"type": "youtube", "text": text[-220:]})
            time.sleep(0.35 if self.on else 0.7)


def main():
    threading.Thread(target=commands, daemon=True).start()
    shown = Shown()
    while shown.on is not False:
        time.sleep(0.3)
    try:
        import warnings
        warnings.simplefilter("ignore")
        import numpy as np
        import soundcard as sc
    except Exception as e:
        return emit({"type": "missing", "text": str(e)[:200]})

    lock = threading.Lock()
    heard = []  # blocks of a quarter second

    def listen():
        while True:
            try:
                speaker = sc.default_speaker()
                mic = sc.get_microphone(id=str(speaker.name), include_loopback=True)
                started = time.time()
                with mic.recorder(samplerate=RATE, blocksize=RATE // 8) as rec:
                    # Now and then again: the speaker can change.
                    while time.time() - started < 60:
                        data = rec.record(numframes=RATE // 4)
                        mono = data.mean(axis=1) if data.ndim > 1 else data
                        with lock:
                            heard.append(mono.astype("float32"))
                            del heard[:-60]
            except Exception:
                time.sleep(2)

    threading.Thread(target=listen, daemon=True).start()

    def to_google():
        silent = 0
        while video["cloud"]:
            time.sleep(0.1)
            with lock:
                blocks = list(heard)
                heard.clear()
            if shown.on is not False:
                continue
            for b in blocks[-8:]:
                # A pause is sent for two seconds, so that the sentence ends.
                silent = 0 if float(np.sqrt(np.mean(b * b))) >= 0.001 else silent + 1
                if silent <= 8:
                    pcm = (np.clip(b, -1, 1) * 32767).astype("<i2").tobytes()
                    emit({"type": "sound", "data": base64.b64encode(pcm).decode()})

    to_google()
    # Only the way without Google needs a model in memory.
    name, model = load()
    if model is None:
        return emit({"type": "missing", "text": "No speech model is installed."})
    english = name.endswith(".en")
    emit({"type": "ready", "model": name, "english": english})

    # Singing, music and other languages give a model weak guesses. Showing
    # those would be worse than showing nothing.
    floor = -0.65 if english else -0.95
    language, unsure, seen, told = None, 0, 0, False
    while True:
        time.sleep(0.15)
        to_google()
        if shown.on is not False:
            with lock:
                heard.clear()
            language, unsure, seen, told = None, 0, 0, False
            continue
        with lock:
            blocks = list(heard)
        if len(blocks) < 6 or len(blocks) - seen < 5:
            continue
        loud = [float(np.sqrt(np.mean(b * b))) for b in blocks]
        if max(loud) < 0.002:
            with lock:
                del heard[: len(blocks)]
            seen = 0
            continue
        audio = np.concatenate(blocks)
        segments, info = model.transcribe(
            audio, beam_size=1, language="en" if english else language,
            condition_on_previous_text=False, without_timestamps=True,
            vad_filter=True, temperature=0.0)
        words = [s.text.strip() for s in segments
                 if s.no_speech_prob < 0.6 and s.avg_logprob > floor and s.compression_ratio < 2.3]
        text = " ".join(w for w in words if w)
        if not english and language is None and info.language_probability > 0.8:
            language = info.language
        # A new video can be in another language.
        unsure = 0 if text else unsure + 1
        if text:
            told = False
        elif unsure >= 8:
            language = None
            if not told:
                told = True
                emit({"type": "unclear"})
        # A pause or enough words ends the sentence.
        pause = max(loud[-2:]) < max(loud) * 0.12
        final = pause or len(blocks) >= 24
        if text and shown.on is False:
            emit({"type": "caption", "text": text[-220:], "final": final})
        with lock:
            if final:
                del heard[: len(blocks)]
                seen = 0
            else:
                seen = len(blocks)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
