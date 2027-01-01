"""Reads commands from stdin without waiting inside a read.

On Windows a thread that waits on stdin blocks every library that loads
meanwhile, and the helper then hangs for good. So look first, and read only
what is there."""
import ctypes
import msvcrt
import os
import time


def lines(pause=0.1):
    """Each line as text, until the other end closes."""
    kernel32 = ctypes.WinDLL("kernel32")
    pipe = ctypes.c_void_p(msvcrt.get_osfhandle(0))
    ready = ctypes.c_ulong()
    rest = b""
    while kernel32.PeekNamedPipe(pipe, None, 0, None, ctypes.byref(ready), None):
        if not ready.value:
            time.sleep(pause)
            continue
        *whole, rest = (rest + os.read(0, ready.value)).split(b"\n")
        for line in whole:
            yield line.decode("utf-8", "replace").strip()
