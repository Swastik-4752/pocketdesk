"""Starts Jarvis with its on/off key while Jarvis is closed.

Usage: key_watch.py <F1 to F12, "Ctrl twice", or "saved" for the one in the settings> <process id of Jarvis, or 0> <note file> <command...>
Sleeps until that Jarvis has ended, and only then watches. For an F key it asks
Windows for this single key and sees no other. For Ctrl it looks whether left
Ctrl is down, and only around a tap whether any other key is too. Nothing is
kept. A newer copy replaces it."""
import ctypes
import json
import os
import subprocess
import sys
import time
from ctypes import wintypes

kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
user32 = ctypes.WinDLL("user32", use_last_error=True)
HANDLE = wintypes.HANDLE
kernel32.CreateMutexW.restype = kernel32.CreateEventW.restype = kernel32.OpenProcess.restype = HANDLE
kernel32.WaitForSingleObject.argtypes = [HANDLE, wintypes.DWORD]
kernel32.WaitForMultipleObjects.argtypes = [wintypes.DWORD, ctypes.POINTER(HANDLE), wintypes.BOOL, wintypes.DWORD]
kernel32.SetEvent.argtypes = kernel32.ResetEvent.argtypes = [HANDLE]
user32.GetAsyncKeyState.restype = ctypes.c_short
user32.MsgWaitForMultipleObjects.argtypes = [
    wintypes.DWORD, ctypes.POINTER(HANDLE), wintypes.BOOL, wintypes.DWORD, wintypes.DWORD]
FOREVER = 0xFFFFFFFF
NAME = "Local\\JarvisKeyWatch"


CTRL = 0xA2
OTHERS = [vk for vk in range(1, 0xE0) if vk not in (0x11, CTRL, 3, 7, 0x0A, 0x0B, 0x0E, 0x0F)
          and not 0x15 <= vk <= 0x1A and not 0x1C <= vk <= 0x1F] + [0xE2]


class CtrlTaps:
    """Two brief taps of Ctrl on its own, as in jarvis-key.js."""

    def __init__(self, gap=0.4, tap=0.25):
        self.gap, self.tap = gap, tap
        self.up, self.held, self.clean, self.second, self.since = None, False, True, False, 0

    def sample(self, held, other, now):
        if self.up is not None and now - self.up > self.gap and not held:
            self.up = None
        if not held and not self.held and self.up is None:
            return False
        if other():
            self.clean, self.up = False, None
        if held and not self.held:
            self.held, self.since, self.clean = True, now, not other()
            self.second = self.clean and self.up is not None and now - self.up <= self.gap
            self.up = None
        elif not held and self.held:
            self.held = False
            good = self.clean and now - self.since <= self.tap
            if good and self.second:
                return True
            self.up = now if good else None
        return False


def wait_for_ctrl(leave):
    """True after a double tap, False when a newer copy takes over."""
    down = lambda vk: user32.GetAsyncKeyState(vk) < 0
    other = lambda: any(down(vk) for vk in OTHERS)
    taps = CtrlTaps()
    while kernel32.WaitForSingleObject(leave, 15) != 0:
        if taps.sample(down(CTRL), other, time.monotonic()):
            return True
    return False


def wait_for_key(number, leave):
    message = wintypes.MSG()
    # 0x4000: holding the key down is one press.
    while not user32.RegisterHotKey(None, 1, 0x4000, 0x6F + number):
        if kernel32.WaitForSingleObject(leave, 2000) == 0:
            return False
    try:
        while True:
            if user32.MsgWaitForMultipleObjects(1, ctypes.byref(HANDLE(leave)), False, FOREVER, 0x04FF) == 0:
                return False
            pressed = False
            while user32.PeekMessageW(ctypes.byref(message), None, 0, 0, 1):
                pressed = pressed or message.message == 0x0312
            if pressed:
                return True
    finally:
        # Jarvis takes the key itself, and its own copy of this one takes over.
        user32.UnregisterHotKey(None, 1)


def main():
    key, pid, note, command = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4:]
    if key == "saved":
        try:
            with open(os.path.join(os.path.dirname(note), "preferences.json"), encoding="utf-8") as f:
                key = json.load(f).get("jarvisKey") or "F9"
        except Exception:
            key = "F9"
    if key == "off":
        return
    number = 0 if key == "Ctrl twice" else int(key[1:])
    if not 0 <= number <= 12:
        return
    leave = kernel32.CreateEventW(None, False, False, NAME + "Leave")
    alone = kernel32.CreateMutexW(None, False, NAME)
    if kernel32.WaitForSingleObject(alone, 0) not in (0, 0x80):
        kernel32.SetEvent(leave)
        if kernel32.WaitForSingleObject(alone, 5000) not in (0, 0x80):
            return
    kernel32.ResetEvent(leave)
    if pid:
        jarvis = kernel32.OpenProcess(0x00100000, False, pid)  # only to wait for its end
        if jarvis:
            both = (HANDLE * 2)(leave, jarvis)
            if kernel32.WaitForMultipleObjects(2, both, False, FOREVER) == 0:
                return
    while wait_for_key(number, leave) if number else wait_for_ctrl(leave):
        with open(note, "w") as f:
            f.write(str(int(time.time() * 1000)))
        subprocess.Popen(command)
        if kernel32.WaitForSingleObject(leave, 45000) == 0:
            return


if __name__ == "__main__":
    main()
