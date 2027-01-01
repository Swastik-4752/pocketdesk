"""YouTube's own captions, through the page's accessibility tree.

Presses the CC button of the player once per video, without the mouse or the
keyboard and without bringing the browser to the front, and reads the caption
that shows. Works only while the video's tab is the visible tab of its window."""
import ctypes
import ctypes.wintypes as wt
import re
import sys
import time

DESCENDANTS = 4
CLASS, TYPE = 30012, 30003
TOGGLE, TEXT = 10015, 50020


def plain(s):
    return re.sub(r"[\W_]+", " ", str(s or "").lower()).strip()


user32 = ctypes.WinDLL("user32")
EACH = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)


def browser_windows():
    """Handle and title. Asks Windows, so a busy program can't hold this up."""
    found = []

    def one(h, _):
        name = ctypes.create_unicode_buffer(64)
        user32.GetClassNameW(wt.HWND(h), name, 64)
        if name.value == "Chrome_WidgetWin_1" and user32.IsWindowVisible(wt.HWND(h)):
            title = ctypes.create_unicode_buffer(512)
            user32.GetWindowTextW(wt.HWND(h), title, 512)
            found.append((h, title.value))
        return True

    user32.EnumWindows(EACH(one), 0)
    return found


class YouTube:
    def __init__(self):
        sys.coinit_flags = 0  # this thread has no message loop
        import comtypes
        import comtypes.client
        try:
            comtypes.CoInitializeEx(0)
        except OSError:
            pass
        comtypes.client.GetModule("UIAutomationCore.dll")
        from comtypes.gen import UIAutomationClient as U
        self.U = U
        self.ui = comtypes.client.CreateObject(U.CUIAutomation, interface=U.IUIAutomation)
        self.pressed = set()  # videos whose button was pressed or found on
        self.english = False
        self.mine = False     # turned on from here, not by the person
        self.none = {}        # videos without captions: how often it was tried
        self.player = self.button = self.window = None
        self.found = self.tried = ""
        self.when = 0
        self.cache = self.ui.CreateCacheRequest()
        self.cache.AddProperty(CLASS)

    def parts(self, root):
        """Everything below an element with its class, in one request."""
        every = root.FindAllBuildCache(DESCENDANTS, self.ui.CreateTrueCondition(), self.cache)
        for i in range(every.Length):
            e = every.GetElement(i)
            yield e.CachedClassName or "", e

    def find(self, title):
        want = plain(title)
        if not want:
            return None
        windows = [h for h, name in browser_windows() if "YouTube" in name and want in plain(name)]
        # The same player as last time is asked again without a search.
        if self.found == title and self.button:
            try:
                if self.window in windows and self.button.CurrentClassName:
                    return self.button
            except Exception:
                pass
        self.button, self.found = None, title
        for h in windows:
            w = self.player = self.ui.ElementFromHandle(h)
            self.window = h
            for name, e in self.parts(w):
                if "html5-video-player" in name:
                    self.player = e
                elif "ytp-subtitles-button" in name:
                    self.button = e
                    return e
        return None

    def look(self, title):
        """None: YouTube has nothing for this video. Otherwise the caption
        that shows now, which is "" between two sentences."""
        button = self.find(title)
        if not button:
            # The tab went to the back. Its captions come back with it. English
            # can be followed by its sound until then.
            return "" if title in self.pressed and not self.english else None
        toggle = button.GetCurrentPattern(TOGGLE)
        if not toggle:
            return None
        toggle = toggle.QueryInterface(self.U.IUIAutomationTogglePattern)
        if toggle.CurrentToggleState != 1:
            # Pressed before and off again: the person does not want them.
            if title in self.pressed:
                return ""
            if self.none.get(title, 0) >= 2:
                return None
            # The page needs a moment to say that it is on. A second press
            # before that would turn it off again.
            if self.tried == title and time.time() - self.when < 2.5:
                return None
            self.when = time.time()
            self.none[title] = self.none.get(title, 0) + 1
            toggle.Toggle()
            self.tried = title
            return None
        if self.tried == title and title not in self.pressed:
            self.mine = True
        self.pressed.add(title)
        box = next((e for name, e in self.parts(self.player) if "caption-window" in name), None)
        if not box:
            return ""
        words = box.FindAll(DESCENDANTS, self.ui.CreatePropertyCondition(TYPE, TEXT))
        lines = [words.GetElement(i).CurrentName or "" for i in range(words.Length)]
        text = re.sub(r"\s+", " ", " ".join(lines)).strip()
        if text:
            self.english = len(re.findall(r"[A-Za-z]", text)) > len(text) * 0.6
        return text

    def release(self, title):
        """Off again, but only if it was turned on from here."""
        button = self.mine and self.find(title)
        if not button:
            return
        toggle = button.GetCurrentPattern(TOGGLE).QueryInterface(self.U.IUIAutomationTogglePattern)
        if toggle.CurrentToggleState == 1:
            toggle.Toggle()
        self.mine, self.tried = False, ""
        self.pressed.discard(title)
        self.none.pop(title, None)

    def video_id(self, title):
        want = plain(title)
        for h, name in browser_windows():
            if "YouTube" not in name or want not in plain(name):
                continue
            page = self.ui.ElementFromHandle(h).FindFirst(
                DESCENDANTS, self.ui.CreatePropertyCondition(TYPE, 50030))
            value = page and page.GetCurrentPattern(10002)
            if value:
                url = value.QueryInterface(self.U.IUIAutomationValuePattern).CurrentValue or ""
                m = re.search(r"youtube\.com/(?:watch\?(?:.*&)?v=|shorts/)([\w-]{11})", url)
                if m:
                    return m[1]
        return ""


if __name__ == "__main__" and len(sys.argv) == 3 and sys.argv[1] == "--id":
    print(YouTube().video_id(sys.argv[2]))
